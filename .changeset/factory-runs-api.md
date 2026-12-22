---
'zooid': minor
---

The daemon serves the software factory's runs and metrics at `GET /_fabrium/v1/factory/runs`, for the Factory page of the Fabrium web UI. Only admins and owners of the workforce space may call it. It passes the filters `state`, `repo`, `since`, and `until` to the factory's `GET /v1/factory/runs` with the factory's token, which never reaches the browser. It is off (`404`) unless `FABRIUM_FACTORY_URL` and `FABRIUM_FACTORY_TOKEN_FILE` (a file with the factory's `FACTORY_API_TOKEN`) are set. `deploy.sh --factory` generates the token when the factory has none and writes the daemon's copy, and the next `deploy.sh` sets both variables. Caddy now sends only the factory's webhook and `/health` to it, so the run API is not public.
