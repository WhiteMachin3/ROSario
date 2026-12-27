# ROSario · Arquitectura

[FAQ](es.md) · [English](architecture.md)

## Servicios y almacenamiento

El navegador se comunica con Nginx. Solo la API accede a la base de datos de campañas. Las bases 0 y 1 de Redis comparten el mismo límite de memoria.

```mermaid
flowchart LR
  UI[React] -->|HTTPS| N[Nginx]
  N -->|HTTP / WebSocket| A[FastAPI]
  A --> S[(SQLite)]
  A --> V["Archivos"]
  A <--> R[(Redis)]
  R <--> W1[Celery ROS 1]
  R <--> W2[Celery ROS 2]
```

## Sesión del operador

La API comprueba una cookie firmada en las peticiones protegidas. Tras recargar, el navegador vuelve a consultar la sesión. Al salir se borra la cookie de ese navegador.

```mermaid
sequenceDiagram
  participant UI as React
  participant API as FastAPI
  UI->>API: GET /api/v1/auth/status
  API-->>UI: Sin sesión
  UI->>API: POST /api/v1/auth/login
  API-->>UI: Cookie firmada si el acceso es válido
  UI->>API: GET /api/v1/campaigns/active
  API-->>UI: Campaña activa
  UI->>API: POST /api/v1/auth/logout
  API-->>UI: Borrar cookie
```

## Ciclo de vida de los datos

Al eliminar una campaña se confirman los cambios en la base de datos antes de limpiar los archivos y Redis. El mantenimiento reintenta las limpiezas pendientes. Las copias ya exportadas quedan fuera de este proceso.

```mermaid
flowchart TD
  C[Campaña] --> H[Historial y evidencias]
  H --> E[Copia exportada]
  H --> D[Borrado confirmado en SQLite]
  D --> F[Limpieza de archivos y Redis]
  F -->|Pendiente| M[Mantenimiento]
  M --> F
```

[Copias y recuperación](data-integrity.md)
