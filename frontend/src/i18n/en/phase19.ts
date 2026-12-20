/** Traduzioni inglesi — Fase 19: trasformazione geometria, forme dominio,
 * campi risultati con contorni, layout fisica. */
const phase19: Record<string, string> = {
  // Geometria: rotazione e spostamento
  'Ruota e sposta geometria': 'Rotate and move geometry',
  'Carica un file STL per ruotarlo o spostarlo.': 'Load an STL file to rotate or move it.',
  "La rotazione avviene attorno al centro della geometria (gradi); lo spostamento è in metri. L'originale resta in constant/triSurface/.original/.":
    'Rotation happens around the geometry centre (degrees); translation is in metres. The original stays in constant/triSurface/.original/.',
  'Rotazione (gradi)': 'Rotation (degrees)',
  'Asse {axis}': 'Axis {axis}',
  'Rotazione {axis} (°)': 'Rotation {axis} (°)',
  'Spostamento (m)': 'Translation (m)',
  'Spostamento {axis} (m)': 'Translation {axis} (m)',
  'Azzera': 'Reset',
  'Applica trasformazione': 'Apply transform',
  'Geometria trasformata': 'Geometry transformed',
  'Trasformazione non applicata': 'Transform not applied',

  // Dominio mesh: coordinate separate e forme
  'Dominio Computazionale': 'Computational domain',
  "Caso 2D: dominio nel piano X-Y e un solo strato di celle lungo Z. Lo spessore è l'estensione Z del dominio.":
    '2D case: domain on the X-Y plane and a single cell layer along Z. The thickness is the Z extent of the domain.',
  'Inserisci minimo e massimo del dominio per ogni asse, in metri.':
    'Enter the domain minimum and maximum for each axis, in metres.',
  'Min {axis}': 'Min {axis}',
  'Max {axis}': 'Max {axis}',
  'Spessore Z (m)': 'Z thickness (m)',
  'Forma dominio': 'Domain shape',
  'Rettangolo / Parallelepipedo': 'Rectangle / Box',
  'Dominio a scatola: rettangolo in 2D, parallelepipedo in 3D':
    'Box domain: rectangle in 2D, rectangular cuboid in 3D',
  'Cilindro (asse X)': 'Cylinder (X axis)',
  'Sezione circolare nel piano Y-Z, ingresso e uscita circolari':
    'Circular section on the Y-Z plane, circular inlet and outlet',
  'Condotto con inlet circolare': 'Duct with circular inlet',
  'Ingresso circolare, uscita rettangolare, pareti di transizione':
    'Circular inlet, rectangular outlet, transition walls',
  'Le forme cilindro e condotto generano una mesh O-grid a 5 blocchi con blockMesh in 3D.':
    'Cylinder and duct shapes generate a 5-block O-grid mesh with 3D blockMesh.',
  'Disponibile solo con dominio a scatola': 'Available only with a box domain',
  'Un solo strato di celle lungo z, dominio X-Y': 'One cell layer along z, X-Y domain',

  // Risultati: campi e contorni
  'Pressione statica (p)': 'Static pressure (p)',
  'Pressione totale (p tot)': 'Total pressure (p tot)',
  'Velocità (U)': 'Velocity (U)',
  'Vorticità': 'Vorticity',
  'Energia cinetica turbolenta (k)': 'Turbulent kinetic energy (k)',
  'Dissipazione specifica (omega)': 'Specific dissipation (omega)',
  'Dissipazione (epsilon)': 'Dissipation (epsilon)',
  'Temperatura (T)': 'Temperature (T)',
  'Viscosità turbolenta (nut)': 'Turbulent viscosity (nut)',
  'Diffusività termica turbolenta (alphat)': 'Turbulent thermal diffusivity (alphat)',
  'Flusso termico parete': 'Wall heat flux',
  "Frazione d'acqua (alpha.water)": 'Water fraction (alpha.water)',
  'Pressione modificata (p_rgh)': 'Modified pressure (p_rgh)',
  'Superficie del dominio (contorni)': 'Domain surface (contours)',
  'Linee di flusso (streamlines)': 'Streamlines',
}

export default phase19
