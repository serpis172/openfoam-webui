FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8

# Installa dipendenze base
RUN apt-get update && apt-get install -y \
    software-properties-common \
    curl \
    gnupg \
    lsb-release \
    python3 \
    python3-pip \
    build-essential \
    git \
    ca-certificates \
    libgl1 \
    libglu1-mesa \
    libxrender1 \
    # xvfb serve a pyvista per l'anteprima dei risultati in un container
    # senza display (thumbnails.py chiama pyvista.start_xvfb()).
    xvfb \
    && rm -rf /var/lib/apt/lists/*

# Metodo 1: Installa OpenFOAM dalla repository ufficiale (ESI Group)
RUN curl -fsSL https://dl.openfoam.com/add-debian-repo.sh | bash \
    && apt-get update \
    && apt-get install -y openfoam2406-default \
    && rm -rf /var/lib/apt/lists/*

# Imposta variabili d'ambiente OpenFOAM
ENV OPENFOAM_BASHRC=/opt/openfoam2406/etc/bashrc
ENV PATH=/opt/openfoam2406/platforms/linux64GccDPInt32Opt/bin:$PATH

# I pacchetti .deb ESI installano (di norma) in /usr/lib/openfoam/openfoam2406;
# il percorso /opt/openfoam2406 usato da OPENFOAM_BASHRC potrebbe non
# esistere: lo si collega qui se manca e si verifica in fase di BUILD che
# blockMesh parta davvero. Meglio un build che fallisce con un messaggio
# chiaro che un worker che parte "sano" e poi fallisce ogni job di
# meshing con "command not found" (codice 127).
RUN if [ ! -e /opt/openfoam2406/etc/bashrc ] && [ -d /usr/lib/openfoam/openfoam2406 ]; then \
        ln -s /usr/lib/openfoam/openfoam2406 /opt/openfoam2406; \
    fi \
    && bash -c 'source "$OPENFOAM_BASHRC" && blockMesh -help >/dev/null' \
    || (echo "ERRORE: OpenFOAM non utilizzabile via $OPENFOAM_BASHRC" >&2; exit 1)

# ---------------------------------------------------------------------------
# cfMesh (ROADMAP 3.2): meshatore alternativo a snappyHexMesh, piu' robusto
# su STL "sporchi". Compilato contro l'OpenFOAM installato sopra.
# La compilazione e' best-effort: se fallisce l'immagine resta utilizzabile
# con blockMesh/snappyHexMesh, e il worker risponde con un errore chiaro
# quando si chiede cfMesh (check_mesh_inputs + cartesianMesh non trovato).
# ---------------------------------------------------------------------------
ARG CFMESH_REF=v1.1.1
RUN source "$OPENFOAM_BASHRC" \
    && git clone --depth 1 --branch "$CFMESH_REF" https://github.com/cfmesh/cfmesh.git /opt/cfmesh \
    && cd /opt/cfmesh \
    && ./Allwmake -j"$(nproc)" > /tmp/cfmesh-build.log 2>&1 \
    || (echo "ATTENZIONE: cfMesh non compilato, cartesianMesh non disponibile" >&2; tail -n 20 /tmp/cfmesh-build.log >&2 || true)

# cfMesh installa i binari nelle cartelle OpenFOAM dell'utente ($FOAM_USER_APPBIN)
# e le librerie in $FOAM_USER_LIBBIN: vanno nel PATH/LD_LIBRARY_PATH anche per
# i processi lanciati da celery (che ripartono da una bash pulita).
ENV PATH=/root/OpenFOAM/platforms/linux64GccDPInt32Opt/bin:/opt/cfmesh/bin:$PATH
ENV LD_LIBRARY_PATH=/root/OpenFOAM/platforms/linux64GccDPInt32Opt/lib:$LD_LIBRARY_PATH

WORKDIR /app

# Installa dipendenze Python
COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt

COPY tasks.py mesh_export.py mesh_validation.py file_locking.py thumbnails.py .

# ponytail: prima girava come utente "foam" non-root, ma il container
# api (backend/Dockerfile) gira come root di default e crea le cartelle
# dei casi nello stesso volume Docker condiviso (cases:/data). Un
# volume creato/scritto per primo da root non e' scrivibile da un altro
# utente senza permessi espliciti - ogni job di mesh/run avrebbe
# fallito al primo file scritto con Permission Denied. Nessun test
# Python a singolo processo lo becca: serve un vero deploy
# multi-container per vederlo. Stessa fiducia (root) di entrambi i
# lati del volume condiviso, non una via di mezzo con UID che devono
# combaciare per sempre.
# --pool=solo: con il pool prefork (default) il processo figlio di celery
# lancia i binari OpenFOAM e questi muoiono subito con SIGSEGV (exit -11),
# senza stampare nulla. SysV/MPI e' inizializzato in una Python che ha gia'
# thread aperti (kombu, backend Redis): il fork lascia lo stato del loader
# incoerente e il primo OpenFOAM che parte crasha. Verificato su
# blockMesh e cartesianMesh: prefork -> -11, solo -> mesh generata. Il
# worker qui e' gia' limitato a un job alla volta (mem_limit/cpus nel
# compose), quindi il pool solo non toglie parallelismo utile.
CMD ["celery", "-A", "tasks", "worker", "--loglevel=info", "--pool=solo", "--concurrency=1"]