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

# Redis volutamente irraggiungibile: le sessioni e il rate limit dei login
# cadono sul fallback in memoria, che ogni test isola. Con un Redis vero sulla
# porta 6379 (facile in locale) lo stato dei tentativi di login sopravvive tra
# un test e l'altro e la suite diventa dipendente dall'ordine (429 inatteso).
os.environ.setdefault("REDIS_URL", "redis://127.0.0.1:1/0")

# Alcuni moduli di test fanno `os.environ["REDIS_URL"] = "redis://localhost:6379/0"`
# al momento dell'import (abitudine precedente a questo conftest). Quella
# assegnazione vince su `setdefault` e, siccome `settings` viene costruito al
# primo import di `app.config`, il valore finale dipendeva dall'ordine dei
# moduli: con un Redis vero attivo in locale le sessioni e il contatore dei
# tentativi di login finivano nel Redis condiviso e la suite diventava
# dipendente dall'ordine (un test di login riceveva 429 per i tentativi dei
# test precedenti). Importare qui `app.config` congela il singleton sulle
# impostazioni isolate prima che qualsiasi test le sovrascriva.
import app.config  # noqa: E402,F401
