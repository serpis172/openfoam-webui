"""Setup comune dei test backend.

`app.config` crea `<DATA_ROOT>/cases` all'import. Con il default `/data`
questo funziona in CI (root) ma fallisce su una macchina di sviluppo senza
permessi sulla radice del filesystem: la suite moriva in collection con
`PermissionError: '/data'` prima di eseguire un solo test. Qui si imposta un
DATA_ROOT temporaneo *prima* che `app.config` venga importato (conftest viene
caricato per primo), lasciando invariato il comportamento in produzione.

Chi ha gia' impostato DATA_ROOT non viene toccato.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp(prefix="ofweb-tests-"))
