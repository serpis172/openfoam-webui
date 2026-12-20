from pathlib import Path
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.constants import ALLOWED_SOLVERS, PATCH_2D, PATCH_BASE, PATCH_STL_MESHERS

# ponytail: whitelist chiuso. Ogni stringa qui finisce cruda in un dict
# OpenFOAM (system/controlDict, turbulenceProperties) o come argv[0] di
# un subprocess (worker/tasks.py). Un solver/turbulenceModel arbitrario
# permette RCE via #codeStream nel dict o exec di binario a piacere.
# Aggiungere qui, non rimuovere il whitelist, se serve un nuovo solver.
#
# DUPLICAZIONE VOLUTA, non DRY da correggere: worker/tasks.py ha la stessa
# whitelist ALLOWED_SOLVERS ripetuta perche' config.json puo' essere
# riscritto a mano dall'editor di testo (PUT /files/{id}/text/config.json),
# che bypassa questa validazione pydantic - il worker e' l'ultima linea di
# difesa prima che "solver" diventi argv[0] di un subprocess reale. Se
# aggiungi/rimuovi un solver qui, aggiorna anche worker/tasks.py.
ALLOWED_TURBULENCE_MODELS = {
    "kOmegaSST",
    "kEpsilon",
    "SpalartAllmaras",
    "realizableKE",
    "RNGkEpsilon",
    # LES (subgrid model WALE/Smagorinsky) e DES ibrido (simulationType LES in OpenFOAM)
    "WALE",
    "Smagorinsky",
    "kOmegaSSTDES",
    "SpalartAllmarasDES",
}
LES_TURBULENCE_MODELS = {"WALE", "Smagorinsky"}
DES_TURBULENCE_MODELS = {"kOmegaSSTDES", "SpalartAllmarasDES"}


class CaseCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    solver: str = "simpleFoam"
    description: str = Field(default="", max_length=2000)
    template: str = Field(default="", max_length=60)

    @field_validator("solver")
    @classmethod
    def check_solver(cls, v: str) -> str:
        if v not in ALLOWED_SOLVERS:
            raise ValueError(f"Solver non consentito: {v}")
        if v in UNSUPPORTED_SOLVERS:
            raise ValueError(f"Solver {v} non ancora supportato: {UNSUPPORTED_SOLVERS[v]}")
        return v


class CaseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


class CaseMeta(BaseModel):
    id: str
    name: str
    solver: str = "simpleFoam"
    description: str = ""
    created_at: str = ""
    updated_at: str = ""
    last_job_id: Optional[str] = None


class PhysicsConfig(BaseModel):
    solver: str = "simpleFoam"
    fluid: str = "air"
    nu: float = 1.5e-05
    rho: float = 1.225
    turbulence: str = "kOmegaSST"
    laminar: bool = False
    velocity: List[float] = [10.0, 0.0, 0.0]
    pressure: float = 0.0
    end_time: float = 1000.0
    write_interval: float = 100.0
    delta_t: float = 1.0
    # Solo per solver buoyant (scambio termico): temperatura di
    # riferimento in Kelvin e vettore gravità. Ignorati per solver
    # incompressibili puri (nessun effetto sul dict generato).
    temperature: float = Field(default=300.0, gt=0, description="Kelvin")
    gravity: List[float] = [0.0, 0.0, -9.81]
    # Solo per interFoam (multifase): proprieta' della seconda fase e
    # tensione superficiale. Per gli altri solver sono ignorati.
    rho2: float = Field(default=1.0, gt=0, description="kg/m3")
    nu2: float = Field(default=1.48e-05, gt=0, description="m2/s")
    surface_tension: float = Field(default=0.07, ge=0, description="N/m")
    initial_alpha: float = Field(
        default=0.5, ge=0, le=1, description="frazione di volume iniziale della fase primaria"
    )

    @field_validator("solver")
    @classmethod
    def check_solver(cls, v: str) -> str:
        if v not in ALLOWED_SOLVERS:
            raise ValueError(f"Solver non consentito: {v}")
        if v in UNSUPPORTED_SOLVERS:
            raise ValueError(f"Solver {v} non ancora supportato: {UNSUPPORTED_SOLVERS[v]}")
        return v

    @field_validator("turbulence")
    @classmethod
    def check_turbulence(cls, v: str) -> str:
        if v not in ALLOWED_TURBULENCE_MODELS:
            raise ValueError(f"Modello di turbolenza non consentito: {v}")
        return v

    @model_validator(mode="after")
    def check_buoyant_fluid_compatibility(self):
        # ponytail: i solver buoyant qui generano thermophysicalProperties
        # con equationOfState perfectGas, valido per un gas (aria), non
        # per un liquido (acqua/olio - servirebbe Boussinesq o un EOS
        # diverso, con un coefficiente di dilatazione termica che questa
        # UI non raccoglie ancora). Meglio bloccare con un errore chiaro
        # che generare un dict fisicamente sbagliato che il solver
        # accetta ma calcola densità assurde.
        buoyant_solvers = {"buoyantSimpleFoam", "buoyantPimpleFoam"}
        if self.solver in buoyant_solvers and self.fluid != "air":
            raise ValueError(
                f"Il solver {self.solver} (scambio termico) supporta solo aria come fluido "
                f"in questa versione: {self.fluid} richiederebbe un modello Boussinesq non ancora implementato."
            )
        return self


# ponytail: geometrici, non fisici - il tipo di boundary condition per U/p/k
# (fixedValue, zeroGradient...) resta libero perche' foam_templates/dicts.py lo
# confronta sempre con un elif esplicito (un valore ignoto cade nel ramo
# "else" sicuro). "name" e "patch_type" invece finiscono crudi dentro il
# dict OpenFOAM generato (vedi foam_templates/dicts.py, boundary_field_*):
# senza whitelist un nome tipo '"};\n#codeStream\n{...}' chiude il blocco
# in anticipo e inietta una direttiva OpenFOAM arbitraria nel file scritto
# su disco (potenzialmente RCE al primo run del solver). RefinementBox.name
# aveva gia' questo pattern, qui mancava.
ALLOWED_PATCH_TYPES = {
    "patch",
    "wall",
    "symmetry",
    "symmetryPlane",
    "empty",
    "wedge",
    "cyclic",
}


class BoundaryCondition(BaseModel):
    # ponytail: pattern allargato da ^[a-zA-Z0-9_]+$ a includere '.' e '-'
    # (vedi docs/archive/MESHING_FIXES.md, test_stl_with_multiple_dots): il nome
    # patch per snappyHexMesh viene derivato dal filename STL senza
    # estensione (Path.stem), e file STL reali hanno spesso nomi come
    # "geometry.v2.final.stl". Punto e trattino non abilitano l'injection
    # descritta sopra (non chiudono un blocco dict, non introducono
    # direttive OpenFOAM) - restano esclusi solo i caratteri realmente
    # pericolosi: {} ; # " ' \ newline e gli spazi.
    name: str = Field(default="inlet", min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    patch_type: str = "patch"
    U_type: str = "fixedValue"
    U_value: List[float] = [10.0, 0.0, 0.0]
    p_type: str = "zeroGradient"
    p_value: float = 0.0
    # ponytail: a differenza di U_type/p_type/T_type (confrontati sempre
    # con un elif esplicito - un valore ignoto cade in un ramo sicuro,
    # il valore stesso non finisce mai nel dict), k_type/omega_type
    # venivano scritti CRUDI nel dict per i patch non-wall
    # (foam_templates/dicts.py::boundary_field_scalar: f"type {bc.k_type};").
    # Stessa classe di injection di S1 (bc.name) - trovata convertendo
    # questo campo a foamlib per la Fase 2, non nell'audit iniziale.
    k_type: str = Field(default="fixedValue", pattern=r"^[a-zA-Z0-9_]+$")
    k_value: float = 0.1
    omega_type: str = Field(default="fixedValue", pattern=r"^[a-zA-Z0-9_]+$")
    omega_value: float = 1.0
    # Solo per solver con scambio termico. zeroGradient = parete
    # adiabatica (default, nessun scambio); fixedValue = temperatura
    # imposta (parete calda/fredda, es. le alette di un radiatore).
    T_type: str = "zeroGradient"
    T_value: float = Field(default=300.0, gt=0, description="Kelvin")

    @field_validator("patch_type")
    @classmethod
    def check_patch_type(cls, v: str) -> str:
        if v not in ALLOWED_PATCH_TYPES:
            raise ValueError(f"Tipo di patch non consentito: {v!r}")
        return v


class RefinementDistance(BaseModel):
    """Una fascia di raffinamento a distanza crescente dalla geometria:
    mappa 1:1 su refinementRegions/mode distance di snappyHexMesh. Livelli
    più alti = celle più piccole. Ordinate per distanza crescente, oltre
    l'ultima si torna al livello base della mesh."""

    distance: float = Field(gt=0)
    level: int = Field(ge=0, le=10)


class RefinementBox(BaseModel):
    """Regione di raffinamento indipendente dalla geometria (es. la
    scia dietro un'auto): un box searchableBox + refinementRegions in
    modalità 'inside', livello uniforme su tutto il volume del box."""

    name: str = Field(min_length=1, max_length=40, pattern=r"^[a-zA-Z0-9_]+$")
    min: List[float]
    max: List[float]
    level: int = Field(ge=0, le=10)

    @field_validator("min", "max")
    @classmethod
    def check_three_components(cls, v: List[float]) -> List[float]:
        if len(v) != 3:
            raise ValueError("min/max del box devono avere esattamente 3 componenti (x, y, z)")
        return v


ALLOWED_DOMAIN_SHAPES = {"box", "cylinder", "duct_circular_inlet"}


class MeshSettings(BaseModel):
    mesh_type: str = "blockMesh"
    # Forma del dominio per blockMesh: parallelepipedo (default), cilindro
    # orizzontale (O-grid a 5 blocchi) o condotto da sezione circolare in
    # ingresso a sezione rettangolare in uscita (sempre O-grid).
    domain_shape: str = "box"
    # "2d" = un solo strato di celle lungo z, con i patch `front` e `back`
    # di tipo `empty` (OpenFOAM risolve il caso come bidimensionale).
    # "3d" = comportamento storico: nessun patch aggiuntivo.
    dimension: str = "3d"
    # Solo cfMesh: "internal" mescola il volume racchiuso dallo STL (l'interno
    # di un condotto), "external" il fluido attorno all'oggetto (aerodinamica
    # esterna). cfMesh mescola sempre il volume delimitato dalla superficie:
    # per l'esterno il generatore costruisce un dominio box + oggetto in
    # cavita' (app/cfmesh_domain.py), non basta passargli l'oggetto.
    cfmesh_domain: str = "internal"
    # Solo cfMesh: dimensione massima/minima di cella per system/meshDict.
    # Se assenti si derivano dal dominio e dalla dimensione globale
    # (foam_templates/dicts.py::generate_cfmesh_dict), cosi' una config
    # vecchia senza questi campi resta valida.
    max_cell_size: float | None = None
    min_cell_size: float | None = None
    domain_min: List[float] = [-1.0, -1.0, -1.0]
    domain_max: List[float] = [5.0, 1.0, 1.0]
    cells: List[int] = [60, 20, 20]
    stl_file: str = ""
    # Default sicuro, allineato a frontend/src/stores/wizardStore.ts: un
    # punto vicino al bordo del dominio di default, fuori da una geometria
    # centrata nell'origine. Il vecchio (0, 0, 0) cadeva dentro la
    # geometria e snappyHexMesh produceva 0 celle - la causa piu' frequente
    # dei meshing errors, che restava anche per i casi creati via API o con
    # un config.json scritto a mano.
    location_in_mesh: List[float] = [-0.8, -0.8, 0.8]
    surface_refinement: int = 3
    refinement_levels: int = 2
    layers: int = 3
    first_layer_thickness: float = 0.001
    growth_ratio: float = 1.2
    processors: int = Field(default=4, ge=1, le=64)
    # Vuoti di default = comportamento invariato (livello unico costante
    # vicino alla geometria, come prima). Se valorizzati, sostituiscono
    # surface_refinement con un raffinamento graduato per distanza.
    refinement_distances: List[RefinementDistance] = []
    refinement_boxes: List[RefinementBox] = []

    @field_validator("mesh_type")
    @classmethod
    def known_mesh_type(cls, v: str) -> str:
        allowed = {"blockMesh", "snappyHexMesh", "cfMesh"}
        if v not in allowed:
            raise ValueError(
                f"mesh_type non supportato: {v!r} (ammessi: {', '.join(sorted(allowed))})"
            )
        return v

    @field_validator("dimension")
    @classmethod
    def known_dimension(cls, v: str) -> str:
        allowed = {"2d", "3d", "wedge"}
        if v not in allowed:
            raise ValueError(
                f"dimension non supportata: {v!r} (ammesse: {', '.join(sorted(allowed))})"
            )
        return v

    @field_validator("domain_shape")
    @classmethod
    def known_domain_shape(cls, v: str) -> str:
        if v not in ALLOWED_DOMAIN_SHAPES:
            raise ValueError(
                f"domain_shape non supportata: {v!r} (ammesse: {', '.join(sorted(ALLOWED_DOMAIN_SHAPES))})"
            )
        return v

    @field_validator("cfmesh_domain")
    @classmethod
    def known_cfmesh_domain(cls, v: str) -> str:
        allowed = {"internal", "external"}
        if v not in allowed:
            raise ValueError(
                f"cfmesh_domain non supportato: {v!r} (ammessi: {', '.join(sorted(allowed))})"
            )
        return v

    @field_validator("refinement_distances")
    @classmethod
    def sort_and_dedupe_distances(cls, v: List["RefinementDistance"]) -> List["RefinementDistance"]:
        # snappyHexMesh richiede le distanze in ordine crescente: invece
        # di rifiutare un input disordinato (l'utente lo trascina su un
        # pannello grafico, l'ordine con cui li aggiunge e' arbitrario)
        # lo normalizziamo qui, un punto solo.
        distances_seen = set()
        for item in v:
            if item.distance in distances_seen:
                raise ValueError(f"Distanza duplicata nel raffinamento: {item.distance}")
            distances_seen.add(item.distance)
        return sorted(v, key=lambda item: item.distance)

    @model_validator(mode="after")
    def check_domain_and_cells(self):
        """Errori di geometria del dominio individuati subito, con un
        messaggio leggibile, invece che dentro blockMesh/snappyHexMesh
        (o come IndexError/500 nel generatore) dopo aver messo in coda un
        job. Il caso piu' frequente in pratica: `location_in_mesh` di
        default (0, 0, 0) cade DENTRO la geometria (o fuori dal dominio) e
        snappyHexMesh produce una mesh a 0 celle."""
        for name in ("domain_min", "domain_max", "cells", "location_in_mesh"):
            if len(getattr(self, name)) != 3:
                raise ValueError(f"{name} deve avere esattamente 3 componenti (x, y, z)")

        if any(c < 1 for c in self.cells):
            raise ValueError(f"cells: servono almeno 1 cella per direzione, ricevuto {self.cells}")

        for axis, lo, hi in zip("xyz", self.domain_min, self.domain_max):
            if hi <= lo:
                raise ValueError(
                    f"domain_max deve essere maggiore di domain_min lungo {axis} ({hi} <= {lo})"
                )

        # Solo blockMesh crea i patch `front`/`back` (un solo strato di celle
        # lungo z, vedi generate_block_mesh_dict). snappyHexMesh e cfMesh non
        # li generano: con dimension="2d" la config passava la validazione e
        # il solver falliva dopo, con un errore OpenFOAM poco leggibile.
        if self.dimension != "3d" and self.mesh_type != "blockMesh":
            raise ValueError(
                f"dimension {self.dimension!r} e' supportata solo con mesh_type 'blockMesh': "
                f"{self.mesh_type} non genera i patch 'front' e 'back', quindi il "
                "solver fallirebbe subito. Usa la mesh 3D oppure blockMesh."
            )

        if self.domain_shape != "box" and (self.mesh_type != "blockMesh" or self.dimension != "3d"):
            raise ValueError(
                f"La forma dominio {self.domain_shape!r} e' disponibile solo con blockMesh in 3D"
            )

        if self.mesh_type == "snappyHexMesh":
            for axis, lo, hi, point in zip(
                "xyz", self.domain_min, self.domain_max, self.location_in_mesh
            ):
                if not lo < point < hi:
                    raise ValueError(
                        f"location_in_mesh ({point}) e' fuori dal dominio lungo {axis} "
                        f"[{lo}, {hi}]: deve essere un punto nel fluido, dentro il dominio "
                        "e fuori dalla geometria"
                    )
        return self

    @field_validator("refinement_boxes")
    @classmethod
    def unique_box_names(cls, v: List["RefinementBox"]) -> List["RefinementBox"]:
        names = [box.name for box in v]
        if len(names) != len(set(names)):
            raise ValueError("I nomi delle regioni di raffinamento devono essere unici")
        return v


ALLOWED_FUNCTION_OBJECT_TYPES = {"forces", "probes", "wallHeatFlux"}
_FOAM_NAME = r"^[a-zA-Z0-9_.-]+$"
UNSUPPORTED_SOLVERS = {
    # Tutti i solver in ALLOWED_SOLVERS sono ora supportati. Mantenuto come
    # punto di estensione: aggiungere qui un solver per bloccarlo con un
    # messaggio chiaro finche' i template non sono pronti.
}


class FunctionObject(BaseModel):
    """name/patches/fields finiscono CRUDI in system/controlDict: senza
    questi vincoli un nome tipo 'x;}#codeStream{...' iniettava codice."""

    type: str = "forces"
    name: str = Field(default="forces", min_length=1, max_length=64, pattern=_FOAM_NAME)
    patches: List[str] = ["walls"]
    fields: List[str] = ["p", "U"]
    rho: float = 1.225
    origin: List[float] = [0.0, 0.0, 0.0]
    probe_locations: List[List[float]] = []

    @field_validator("type")
    @classmethod
    def check_type(cls, v: str) -> str:
        if v not in ALLOWED_FUNCTION_OBJECT_TYPES:
            raise ValueError(f"Tipo di function object non consentito: {v!r}")
        return v

    @field_validator("patches", "fields")
    @classmethod
    def check_names(cls, v: List[str]) -> List[str]:
        import re

        for item in v:
            if not re.match(_FOAM_NAME, item) or len(item) > 64:
                raise ValueError(f"Nome non valido: {item!r}")
        return v

    @field_validator("probe_locations")
    @classmethod
    def check_probes(cls, v: List[List[float]]) -> List[List[float]]:
        if any(len(p) != 3 for p in v):
            raise ValueError("Ogni probe deve avere 3 coordinate")
        return v


class RunSettings(BaseModel):
    # Accelerazione GPU/OpenMP dei solver lineari via OGL (ROADMAP 5.1).
    # "none" = solver OpenFOAM standard. Richiede l'immagine worker GPU.
    gpu_executor: str = Field(default="none", pattern=r"^(none|omp|cuda|hip)$")
    clean_start: bool = True
    vtk_all_times: bool = False
    run_check_mesh: bool = True


class CaseConfig(BaseModel):
    physics: PhysicsConfig = PhysicsConfig()
    boundaries: List[BoundaryCondition] = [
        BoundaryCondition(name="inlet"),
        BoundaryCondition(
            name="outlet",
            U_type="zeroGradient",
            p_type="fixedValue",
            p_value=0.0,
        ),
        BoundaryCondition(
            name="walls",
            patch_type="wall",
            U_type="noSlip",
            p_type="zeroGradient",
        ),
    ]
    mesh: MeshSettings = MeshSettings()
    function_objects: List[FunctionObject] = [FunctionObject(type="forces", name="forces")]
    run: RunSettings = RunSettings()

    @model_validator(mode="after")
    def validate_boundary_patches_exist(self):
        """Bug #3 (docs/archive/MESHING_FIXES.md): una boundary condition che referenzia
        un patch inesistente passava questa validazione e falliva molto più
        tardi, con un errore OpenFOAM criptico ("cannot find patch ...")
        durante l'inizializzazione del solver - non durante la generazione
        mesh, che completava "con successo" nonostante il caso fosse rotto.
        Qui il fallimento è immediato, in fase di validazione della config,
        e dice esattamente quali patch sono realmente disponibili."""
        available = self._available_patches()

        for bc in self.boundaries:
            if bc.name not in available:
                raise ValueError(
                    f"Boundary condition '{bc.name}' does not match any mesh patch. "
                    f"Available patches: {', '.join(available)}"
                )

        return self

    def _available_patches(self) -> list[str]:
        """Patch generate dalla mesh; le regole vengono da app.constants e
        sono esposte da /api/meta (`patch_rules`) alla UI.

        blockMesh genera sempre PATCH_BASE; 2D/wedge aggiungono PATCH_2D;
        snappyHexMesh e cfMesh interno aggiungono il patch con lo stem dello
        STL (cfMesh esterno no: il generatore rinomina l'oggetto `walls`)."""
        patches = set(PATCH_BASE)

        if self.mesh.dimension in ("2d", "wedge"):
            patches.update(PATCH_2D)

        if self.mesh.mesh_type == "cfMesh" and self.mesh.cfmesh_domain == "external":
            return sorted(patches)

        if self.mesh.mesh_type in PATCH_STL_MESHERS and self.mesh.stl_file:
            patches.add(Path(self.mesh.stl_file).stem)

        return sorted(patches)
