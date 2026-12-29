---
'zooid': minor
---

A VM stops itself after its auto-stop hours without an agent turn, not after that many hours of uptime: a VM that is working stays up. With `FABRIUM_ACTIVITY_FILE` set, the daemon touches that file when a turn starts, every minute while one runs, and when it ends. The agent VM watcher counts the idle time from the later of that touch and the boot. The setting, its range (1 to 168), and its default (12) stay the same.
