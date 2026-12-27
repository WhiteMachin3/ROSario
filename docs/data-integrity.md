# Integridad de los datos

[FAQ](es.md) · [English](data-integrity.en.md)

## Campañas y reinicios

Cerrar o archivar la campaña activa selecciona otra abierta. Si no queda ninguna, se crea una nueva campaña predeterminada. Borrar una campaña o un escaneo elimina el historial asociado. Si otra campaña referencia un objetivo que se pretende borrar al eliminar la campaña, la API devuelve HTTP 409. Las anotaciones se borran en la misma transacción. La limpieza de archivos y Redis queda pendiente hasta que SQLite confirma la transacción y se reintenta durante el mantenimiento.

La revisión del esquema se guarda en `PRAGMA user_version`. Antes de actualizar, detén todas las instancias que comparten la base y guarda una copia. El bloqueo de arranque requiere que los procesos compartan el directorio SQLite y que el sistema de archivos admita `flock`. El primer proceso de la API recupera los estados interrumpidos. Este bloqueo solo detecta procesos de la API, no comprueba el estado de ejecutores externos.

## Copias y recuperación

Con el proyecto detenido y Python 3 disponible, `make backup` genera una copia de la base, las capturas y las grabaciones. Conserva el original en un lugar privado. El manifiesto SHA-256 detecta corrupción accidental. Usa únicamente copias de procedencia conocida.

`make restore f=backups/archivo.tar.gz` requiere volúmenes vacíos o nuevos. Se comprueban los tres componentes, el manifiesto y la integridad SQLite antes de escribir en los volúmenes. Las copias anteriores sin manifiesto requieren los tres componentes y emiten un aviso. Si la extracción falla por falta de espacio, los volúmenes pueden quedar parcialmente escritos. Conserva la copia y vuelve a intentarlo en un destino vacío.

Para revisar referencias rotas de historial en una copia local detenida, conserva juntos el archivo SQLite y sus archivos auxiliares. Ejecuta `python3 scripts/repair_history.py copia/rosario.db revision` con un directorio de destino nuevo. Revisa `revision/orphan-history.jsonl` y la base resultante en `revision/rosario.db`. La utilidad solo aparta filas de historial con referencias rotas a campañas u objetivos. No sustituye la base desplegada. Si hay otras referencias rotas, se detiene.
