# ROSario — common deployment commands.
#
# Usage: make help              (list all targets)
#        make up                (start the stack)
#        make rebuild s=backend (rebuild one service)
#       make logs s=worker-ros2
#
# Implementation: thin wrapper around docker compose so flags are easy to remember.
# No host dependencies beyond docker compose; no extra binaries required.

SHELL := /bin/bash
COMPOSE := docker compose

.PHONY: help
help:  ## List all available targets
	@awk 'BEGIN {FS = ":.*##"; printf "Available targets:\n"} \
		/^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# ──────────────────────────────────────────────────────────────────────────────
# Core stack (without simulators)
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: up
up:  ## Start the core stack (5 services)
	$(COMPOSE) up -d
	@$(MAKE) --no-print-directory wait

.PHONY: down
down:  ## Stop the core stack (preserves volumes)
	$(COMPOSE) down

.PHONY: restart
restart:  ## Restart the stack
	$(COMPOSE) restart

.PHONY: ps
ps:  ## Show container status
	@$(COMPOSE) ps

# ──────────────────────────────────────────────────────────────────────────────
# Build and reload
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: build
build:  ## Rebuild all images
	$(COMPOSE) build

.PHONY: rebuild
rebuild:  ## Rebuild and recreate one service: make rebuild s=backend
	@if [ -z "$(s)" ]; then echo "Usage: make rebuild s=<service>"; exit 1; fi
	$(COMPOSE) up -d --build $(s)

# ──────────────────────────────────────────────────────────────────────────────
# Logs and diagnostics
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: logs
logs:  ## Follow logs (all services or one service: make logs s=backend)
	@if [ -z "$(s)" ]; then $(COMPOSE) logs -f --tail=80; \
	else $(COMPOSE) logs -f --tail=120 $(s); fi

.PHONY: errors
errors:  ## Show errors in logs (filters known Scapy noise)
	@$(COMPOSE) logs --tail=500 2>&1 | \
		grep -iE "error|exception|traceback|failed" | \
		grep -vE "scapy\.layers|generate_private_key|task .* succeeded" | \
		grep -vE "INJECT/SPOOF DETECTED|attack successful" | \
		head -30

.PHONY: health
health:  ## Show health check status
	@curl -s http://localhost:8000/health/deep | python3 -m json.tool 2>/dev/null \
		|| echo "Backend is not responding — check make ps"

.PHONY: wait
wait:  ## Wait for the stack to become healthy (~30s)
	@bash scripts/health-wait.sh

# ──────────────────────────────────────────────────────────────────────────────
# Shells and utilities
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: shell-backend
shell-backend:  ## Open an interactive backend shell
	$(COMPOSE) exec backend bash

.PHONY: shell-worker
shell-worker:  ## Open a worker shell (use make shell-worker v=1 for ROS 1)
	@svc=worker-ros$(or $(v),2); $(COMPOSE) exec $$svc bash

.PHONY: shell-redis
shell-redis:  ## Open redis-cli
	$(COMPOSE) exec redis redis-cli

.PHONY: shell-db
shell-db:  ## Open a SQLite shell for the backend database
	$(COMPOSE) exec backend sqlite3 /data/rosario.db

# ──────────────────────────────────────────────────────────────────────────────
# Backup and restore
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: backup
backup:  ## Archive the database, PCAPs and bags to ./backups/
	@bash scripts/backup.sh

.PHONY: restore
restore:  ## Restore a backup: make restore f=backups/2026-06-01.tar.gz
	@if [ -z "$(f)" ]; then echo "Usage: make restore f=<archive.tar.gz>"; exit 1; fi
	@bash scripts/restore.sh "$(f)"

# ──────────────────────────────────────────────────────────────────────────────
# Cleanup
# ──────────────────────────────────────────────────────────────────────────────

.PHONY: clean
clean:  ## Call admin reset (database, Redis, PCAPs and bags) without removing images
	@COOKIES=$$(mktemp); \
	curl -s -c "$$COOKIES" -X POST http://localhost:8000/api/v1/auth/login \
		-H 'Content-Type: application/json' \
		-d "{\"password\":\"$${ADMIN_PASSWORD:-rosario}\"}" > /dev/null; \
	curl -s -b "$$COOKIES" -X POST http://localhost:8000/api/v1/admin/reset | python3 -m json.tool; \
	rm -f "$$COOKIES"

.PHONY: nuke
nuke:  ## DESTROY everything: stop stack, remove volumes and images
	@read -p "This deletes the database, PCAPs, bags and images. Confirm? [y/N] " ans; \
		[ "$$ans" = "y" ] && \
		$(COMPOSE) down -v --rmi local --remove-orphans || echo "Cancelled"

.PHONY: build-web
build-web:  ## Build backend and frontend concurrently and propagate either failure
	@$(COMPOSE) build backend & backend_pid=$$!; \
	$(COMPOSE) build frontend & frontend_pid=$$!; \
	status=0; wait $$backend_pid || status=1; wait $$frontend_pid || status=1; exit $$status
