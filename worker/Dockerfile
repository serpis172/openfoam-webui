FROM ubuntu:26.04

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
    && bash -c 'source "$OPENFOAM_BASHRC"; blockMesh -help >/dev/null' \
    || (echo "ERRORE: OpenFOAM non utilizzabile via $OPENFOAM_BASHRC" >&2; exit 1)

# cfMesh (terzo mesher). Compilato dal fork portato a OpenFOAM v2406:
# clone + Allwmake, poi copia dei binari/librerie nell'installazione di
# sistema di OpenFOAM, cosi' cartesianMesh e' in PATH quando il worker
# esegue un job cfMesh. Se la build fallisce, il build dell'immagine
# fallisce (meglio qui che a runtime con "command not found").
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    build-essential \
    zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

RUN bash -lc 'source /opt/openfoam2406/etc/bashrc; set -e; \
    rm -rf /tmp/cfmesh; \
    git clone --depth 1 https://github.com/Codeynamics/cfMesh-Installation-v2406.git /tmp/cfmesh; \
    cd /tmp/cfmesh; \
    chmod +x Allwmake Allwclean; \
    ./Allwmake; \
    if [ -x "$$FOAM_USER_APPBIN/cartesianMesh" ]; then cp "$$FOAM_USER_APPBIN/cartesianMesh" "$$FOAM_APPBIN/"; fi; \
    if [ -d "$$FOAM_USER_LIBBIN" ]; then cp -n "$$FOAM_USER_LIBBIN"/* "$$FOAM_LIBBIN/" 2>/dev/null || true; fi; \
    cartesianMesh -help >/dev/null' \
    || (echo "ERRORE: build cfMesh fallito" >&2; exit 1)

WORKDIR /app

# Installa dipendenze Python
COPY requirements.txt .
# Ubuntu 24.04+ segna l'ambiente Python di sistema come esternamente gestito
# (PEP 668): senza questo flag `pip3 install` si rifiuta di installare.
RUN pip3 install --break-system-packages --no-cache-dir -r requirements.txt

COPY tasks.py constants.py postprocessing.py mesh_pipeline.py run_pipeline.py terminal.py case_lock.py fsutil.py mesh_export.py mesh_validation.py file_locking.py thumbnails.py .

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
# xvfb-run: le miniature (thumbnails.py) renderizzano con VTK, che anche
# "off screen" richiede un display X. -a sceglie un numero di display libero.
# --concurrency=2: due casi indipendenti procedono in parallelo; due job
# sullo stesso caso restano esclusi dal lock Redis per caso
# (case_lock.py, lock:case:<id>). --prefetch-multiplier=1: il worker non
# prende in anticipo job che resterebbero in attesa dietro un caso occupato.
CMD ["xvfb-run", "-a", "celery", "-A", "tasks", "worker", "--loglevel=info", "--concurrency=2", "--prefetch-multiplier=1"]