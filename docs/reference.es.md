# ROSario · Referencia técnica

[Volver a ROSario](../README.es.md)

## Arquitectura (resumen)

```
LAN                     Host del auditor (network_mode: host en los workers)
  otro host ──HTTPS──▶  frontend (nginx :8443 TLS, :8080→301) ──▶ backend (FastAPI :8000) ──▶ redis (:6379)
                                                                          │
                                                            ┌─────────────┴─────────────┐
                                                       worker-ros1 (rospy)         worker-ros2 (rclpy)
```

- **backend** — FastAPI + SQLAlchemy/SQLite + Celery client. API REST + WebSocket (logs/tópicos),
  todo detrás de sesión (ver *Autenticación* más abajo).
- **workers** — `worker-ros1` / `worker-ros2` en `network_mode: host` con `NET_RAW`/`NET_ADMIN`;
  cada uno registra sus módulos en un `MODULE_REGISTRY`. Los módulos `any` se registran en ambos.
- **frontend** — React 18 + Vite + Tailwind + Zustand + TanStack Query. nginx proxy `/api` y `/ws`,
  y termina TLS (certificado autofirmado, autogenerado al arrancar).
- **redis** — broker de Celery + pub/sub de logs en tiempo real (sin RDB/AOF, todo en RAM).

`backend` y `redis` se exponen solo en `127.0.0.1` — inalcanzables directamente desde otros hosts
de la LAN. **El frontend es el único servicio expuesto fuera de localhost** (`0.0.0.0:8443` HTTPS
por defecto): es el único punto de entrada autenticado. Los workers corren en `network_mode: host`
para alcanzar el robot. Sin hot-reload: **un cambio requiere rebuild** de la imagen del servicio.

Las imágenes incluidas usan **ROS 1 Noetic** y **ROS 2 Humble**. La compatibilidad con otros tipos de mensaje depende de los paquetes instalados en cada worker; los tipos propios del robot requieren incorporarlos a su imagen y reconstruirla. En ROS 2, el descubrimiento y algunas comprobaciones se refieren al dominio DDS, no necesariamente a un único host.

---

## Inicio rápido

```bash
# Stack completo (auditor)
docker compose up -d --build
```

UI en `https://localhost:8443` (o `https://<IP-del-host>:8443` desde otro equipo de la LAN).

> [!NOTE]
> **Certificado autofirmado.** El navegador avisará de "conexión no privada" la primera vez —
> esperable, no es un bug: "Avanzado" → "Continuar de todos modos".

> [!TIP]
> **Login.** Contraseña de operador por defecto: **`rosario`** (viene de `ADMIN_PASSWORD` en
> `.env`; si no existe `.env`, se usa ese valor). La UI muestra un aviso persistente mientras
> siga la contraseña por defecto — cámbiala desde **Admin → Seguridad** antes de dejar el stack
> accesible en una LAN real. Ver *Autenticación* más abajo.

> [!TIP]
> **Requisitos de host.** El stack core (5 servicios) necesita ~3 GB de RAM.

Flujo típico: **Scan** (descubre targets por subred; perfil *Completo* o *Seguro para físico*) →
**Recon** (grafo del robot) → **Audit** (lanzar módulos) → **Reports** (hallazgos por severidad,
export, PCAP/bag/logs). Un **dashboard** resume la postura de la campaña (vulnerabilidades agregadas,
operaciones en curso, salud de recursos).

---

## Módulos

**52 módulos** (18 ROS 1 · 25 ROS 2 · 9 `any`) clasificados por fase (`recon` / `exploit` / `post`),
versión ROS (`1` / `2` / `any`) y severidad (`info` → `critical`). Cobertura: reconocimiento de grafo
y red, sniffing RTPS/TCPROS, inyección y spoofing de tópicos/TF, manipulación de
servicios/parámetros/reloj, exfiltración (rosbag, `/rosout`), DoS y suplantación de nodos.

Cada módulo lleva además un **nivel de riesgo físico** (N0 pasivo → N3 puede mover/dañar el robot),
visible en el selector y exigido por el flujo de confirmación para Nivel ≥ 2.

El catálogo en vivo trae además **1 plugin de ejemplo** (`custom_example_recon`, `any`), cargado
automáticamente desde `modules/custom/` en cada worker (sistema de plugins F11, sin tocar
`MODULE_REGISTRY`): funcional pero es plantilla de referencia, no un ataque real. Con él, la API
devuelve **53 módulos** (10 `any`) en vez de los 52 del catálogo de ataques de arriba.

Consulta el [catálogo completo de módulos](modules.es.md) para ver los 52 identificadores, su función, fase y riesgo físico. Los parámetros obligatorios, opcionales y la duración predeterminada proceden del manifiesto del proceso activo; la interfaz los muestra al preparar una auditoría. Con una sesión iniciada, también están disponibles en `GET /api/v1/audits/modules` (a través del proxy HTTPS o desde `localhost:8000`).

---

## Autenticación

Contraseña única de operador (sin usuarios ni roles — sigue siendo una herramienta de un solo
operador). Sesión con cookie firmada; protege toda la API y los WebSocket salvo `/health*`.

- **Contraseña por defecto**: `ADMIN_PASSWORD` en `.env` (`rosario` si no se define). Tiene efecto
  en cada arranque **mientras no la cambies desde la app** — en cuanto la cambias desde
  **Admin → Seguridad**, esa pasa a mandar y `.env` deja de tener efecto hasta que se resetee a
  mano en la DB (fila única `auth_config`, columna `password_source`).
- **Cambiar la contraseña**: Admin → Seguridad → formulario (mínimo 8 caracteres). Invalida
  cualquier sesión abierta en otra pestaña/dispositivo (la que hace el cambio se mantiene logueada).
- **TLS**: el frontend (nginx) termina HTTPS con un certificado **autofirmado**, generado solo al
  primer arranque del contenedor y persistido en el volumen `nginx_certs` (no se regenera en cada
  rebuild, así no se pierde la excepción de confianza ya aceptada en el navegador). El puerto 80
  solo redirige a 443.
- **Scripts que hablan con el backend directo** (`localhost:8000`, sin pasar por nginx/TLS —
  loopback, nunca sale a la red): la cookie de sesión no lleva el flag `Secure` en ese caso
  (`request.url.scheme` decide, no un valor fijo), así que `curl`/Python siguen funcionando ahí sin
  tocar nada.

---

## Configuración

Variables principales (ver `.env.example`): `REDIS_PASSWORD`,
`STALE_SESSION_SECONDS`, `LOG_HISTORY_MAX`, `LOG_HISTORY_TTL_HOURS`, `ADMIN_PASSWORD`,
`FRONTEND_HTTPS_PORT`/`FRONTEND_HTTP_PORT`/`FRONTEND_BIND`. `DATABASE_URL`,
`PCAPS_DIR` y `BAGS_DIR` están fijadas en `docker-compose.yml`; cambiarlas en el
`.env` de la raíz no cambia los contenedores. El frontend habla
con el backend mediante el proxy de nginx (mismo origen), sin CORS cross-origin.

**`REDIS_PASSWORD`** — vacío por defecto (sin auth). Los workers corren en
`network_mode: host`, así que Redis en `127.0.0.1:6379` es alcanzable desde cualquier proceso del
host, no solo desde los contenedores del stack; pon una contraseña en `.env` para cerrar esa vía.
`backend`/`worker-ros{1,2}` ya construyen `REDIS_URL` con las credenciales incluidas.

**Recursos / concurrencia** (para hosts modestos): `WORKER_ROS1_CONCURRENCY` (default 8) y
`WORKER_ROS2_CONCURRENCY` (default 4) limitan cuántos módulos ejecuta cada worker en paralelo;
bájalos si la RAM va justa. Los workers tienen tope de memoria (1 GB).

---

## Desarrollo

```bash
docker compose up -d --build <servicio>          # rebuild de un servicio
# fix rápido en un módulo worker (evita rebuild):
docker cp workers/ros2/modules/<m>.py rosario-worker-ros2-1:/app/modules/<m>.py && docker compose restart worker-ros2
```

Estructura: `backend/` (API), `workers/ros{1,2}/modules/` (+ `shared/rosario_contracts/`),
`frontend/src/`.

---

## Desinstalación completa

`docker compose down` (sin flags) **no borra los datos**: los volúmenes con nombre
(`redis_data`, `app_data`, `pcaps_data`, `bags_data`, `nginx_certs`) sobreviven, así que un
`docker compose up` posterior recupera la misma DB, PCAPs, bags y **certificado TLS** (sin volver
a disparar el aviso de confianza del navegador) — es el comportamiento esperado para poder
reiniciar el stack sin perder el historial. Tampoco los borra un `docker system prune` sin
`--volumes`: solo limpia contenedores parados, imágenes dangling y build cache — los volúmenes
con nombre sobreviven a un `prune` igual que a un `down`.

Para eliminar **todo** — contenedores, volúmenes (DB de auditorías, PCAPs, bags, caché de
Redis) e imágenes construidas localmente de forma
irreversible:

```bash
docker compose down -v --rmi local --remove-orphans
```

- `-v` / `--volumes` — borra `redis_data`, `app_data` (SQLite con todas las campañas/sesiones/
  reports **y la contraseña de operador, si la cambiaste desde la UI**), `pcaps_data`, `bags_data`
  y `nginx_certs` (el próximo arranque genera un cert autofirmado nuevo — el navegador volverá a
  avisar de confianza). **Irreversible**: sin backup previo, el historial de auditorías desaparece.
- `--rmi local` — borra las imágenes construidas con `build:` (`rosario-backend`,
  `rosario-frontend`, `rosario-worker-ros{1,2}`). Deja
  intactas las imágenes solo *pulled* (`redis:7-alpine`, `ros:noetic-ros-base`,
  `ros:humble-ros-base`) por si se van a reutilizar en otro proyecto; para borrarlas también,
  usa `--rmi all` o `docker rmi redis:7-alpine ros:noetic-ros-base ros:humble-ros-base`.
- `--remove-orphans` elimina los contenedores de servicios retirados del proyecto Compose.

Para hacer copia de los datos antes de borrar (por ejemplo, para conservar el histórico de
auditorías de una campaña):

```bash
docker run --rm -v rosario_app_data:/data -v "$PWD":/backup alpine \
  tar czf /backup/rosario_app_data_backup.tar.gz -C /data .
```

Si además quieres borrar el propio checkout del repo (código, `.env`, config local no
versionada): `cd .. && rm -rf rosario/`. Solo tiene sentido tras el `down -v` de arriba —
borrar el directorio sin eso deja contenedores, volúmenes e imágenes huérfanos en Docker.
