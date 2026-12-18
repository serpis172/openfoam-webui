FROM ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8

# Dipendenze base: curl/gnupg/ca-certificates per la repository ESI, Python,
# librerie VTK (libgl1, libglu1-mesa, libxrender1) e xvfb per le miniature.
RUN apt-get update && apt-get install -y \
    curl \
    gnupg \
    ca-certificates \
    python3 \
    python3-pip \
    libgl1 \
    libglu1-mesa \
    libxrender1 \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

# Installa OpenFOAM dalla repository ufficiale (ESI Group)
RUN curl -fsSL https://dl.openfoam.com/add-debian-repo.sh | bash \
    && apt-get update \
    && apt-get install -y openfoam2406-default \
    && rm -rf /var/lib/apt/lists/*

ENV OPENFOAM_BASHRC=/opt/openfoam2406/etc/bashrc

# Il pacchetto ESI installa in /usr/lib/openfoam/openfoam2406; collega
# /opt/openfoam2406 se manca. Verifica in build blockMesh e cartesianMesh
# (cfMesh e' incluso in openfoam2406-default: niente compilazione).
RUN if [ ! -e /opt/openfoam2406/etc/bashrc ] && [ -d /usr/lib/openfoam/openfoam2406 ]; then \
        ln -s /usr/lib/openfoam/openfoam2406 /opt/openfoam2406; \
    fi \
    && bash -c 'source "$OPENFOAM_BASHRC" && blockMesh -help >/dev/null && cartesianMesh -help >/dev/null' \
    || (echo "ERRORE: OpenFOAM o cfMesh (cartesianMesh) non utilizzabili via $OPENFOAM_BASHRC" >&2; exit 1)

WORKDIR /app

# Installa dipendenze Python
COPY requirements.txt .
# PEP 668: pip rifiuta l'ambiente di sistema senza --break-system-packages.
# --ignore-installed: pacchetti di sistema (es. pillow) senza RECORD fanno
# fallire pip con "uninstall-no-record-file".
RUN pip3 install --break-system-packages --ignore-installed --no-cache-dir -r requirements.txt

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
