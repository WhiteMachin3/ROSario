"""Presentation strings for API messages and report exports."""

import re
from typing import Annotated, Any

from fastapi import Header

LanguageHeader = Annotated[str, Header(alias="Accept-Language")]

EN = {
    "worker_name": "Invalid worker name.",
    "restart_error": "The restart request failed.",
    "reset_unavailable": "Could not prepare reset. No data was deleted.",
    "redis_unavailable": "Redis is unavailable.",
    "purge_error": "Could not remove the selected keys.",
    "pattern_error": "Invalid pattern_label. Allowed values: {options}.",
    "signed_out": "Authentication required",
    "invalid_password": "Incorrect password",
    "invalid_current": "Incorrect current password",
    "attempts": "Too many failed attempts. Wait a few minutes before trying again.",
    "missing_report": "Report not found",
    "missing_campaign": "Campaign not found",
    "missing_target": "Target not found",
    "invalid_status": "Invalid status. Choose one of {options}.",
    "pdf_error": "Could not generate the PDF.",
    "report": "Audit report",
    "campaign_report": "Campaign report",
    "consolidated": "Consolidated campaign report",
    "page": "page",
    "of": "of",
    "campaign": "Campaign",
    "module": "Module",
    "target": "Target",
    "overall": "Overall severity",
    "result": "Result",
    "success": "Success",
    "failure": "Failure",
    "date": "Date",
    "report_id": "Report ID",
    "executive": "Executive summary",
    "technical": "Technical summary",
    "no_summary": "No summary available.",
    "findings": "Findings",
    "no_findings": "No findings were recorded.",
    "evidence": "Evidence",
    "confidence": "Confidence",
    "mitigation": "Remediation",
    "raw": "Raw output",
    "hosts": "Hosts assessed",
    "total": "Total findings",
    "no_hosts": "No hosts were assessed in this campaign.",
    "highest": "Highest severity",
    "score": "Security score",
    "by_severity": "Findings by severity",
    "one": "{count} finding",
    "many": "{count} findings",
    "critical": "Critical",
    "high": "High",
    "medium": "Medium",
    "low": "Low",
    "info": "Informational",
    "report_intro": "The {module} assessment of {target} took place on {date}.",
    "campaign_one": "The campaign “{name}” covered {count} host on {date}.",
    "campaign_many": "The campaign “{name}” covered {count} hosts on {date}.",
    "summary_one": "The assessment recorded one finding ({breakdown}).",
    "summary_many": "The assessment recorded {count} findings ({breakdown}).",
    "top": "The most severe finding was “{title}”{cvss}.",
    "priority": "Prioritize this remediation: {title}.",
}

ES = {
    "worker_name": "Nombre de proceso no válido.",
    "restart_error": "Falló la solicitud de reinicio.",
    "reset_unavailable": "No se pudo preparar el restablecimiento. No se borraron datos.",
    "redis_unavailable": "Redis no está disponible.",
    "purge_error": "No se pudieron eliminar las claves seleccionadas.",
    "pattern_error": "Valor de pattern_label no válido. Valores permitidos: {options}.",
    "signed_out": "No autenticado",
    "invalid_password": "Contraseña incorrecta",
    "invalid_current": "Contraseña actual incorrecta",
    "attempts": "Demasiados intentos fallidos. Espera unos minutos.",
    "missing_report": "Reporte no encontrado",
    "missing_campaign": "Campaña no encontrada",
    "missing_target": "Objetivo no encontrado",
    "invalid_status": "Estado no válido. Elige uno de estos valores: {options}.",
    "pdf_error": "No se pudo generar el PDF.",
    "report": "Informe de auditoría",
    "campaign_report": "Informe de campaña",
    "consolidated": "Informe consolidado de campaña",
    "page": "página",
    "of": "de",
    "campaign": "Campaña",
    "module": "Módulo",
    "target": "Objetivo",
    "overall": "Severidad global",
    "result": "Resultado",
    "success": "Éxito",
    "failure": "Fallo",
    "date": "Fecha",
    "report_id": "ID del informe",
    "executive": "Resumen ejecutivo",
    "technical": "Resumen técnico",
    "no_summary": "Sin resumen.",
    "findings": "Hallazgos",
    "no_findings": "No se registraron hallazgos.",
    "evidence": "Evidencia",
    "confidence": "Confianza",
    "mitigation": "Mitigación",
    "raw": "Salida en bruto",
    "hosts": "Hosts evaluados",
    "total": "Hallazgos totales",
    "no_hosts": "No se evaluó ningún host en esta campaña.",
    "highest": "Severidad máxima",
    "score": "Puntuación de seguridad",
    "by_severity": "Hallazgos por severidad",
    "one": "{count} hallazgo",
    "many": "{count} hallazgos",
    "critical": "Crítica",
    "high": "Alta",
    "medium": "Media",
    "low": "Baja",
    "info": "Informativa",
    "report_intro": "El módulo {module} evaluó el objetivo {target} el {date}.",
    "campaign_one": "La campaña «{name}» evaluó {count} host el {date}.",
    "campaign_many": "La campaña «{name}» evaluó {count} hosts el {date}.",
    "summary_one": "Se registró un hallazgo ({breakdown}).",
    "summary_many": "Se registraron {count} hallazgos ({breakdown}).",
    "top": "El hallazgo más grave fue «{title}»{cvss}.",
    "priority": "Se recomienda priorizar la siguiente medida: {title}.",
}


def language(value: str | None) -> str:
    return "es" if value == "es" else "en"


def messages(lang: str | None) -> dict[str, str]:
    return {**EN, **ES} if language(lang) == "es" else EN.copy()


_API_ERROR_EN = {
    "Target no encontrado": "Target not found",
    "Target no disponible": "Target unavailable",
    "Playbook no encontrado": "Playbook not found",
    "Ejecución no encontrada": "Run not found",
    "Payload no encontrado": "Payload not found",
    "Los payloads predefinidos no se pueden modificar": "Built-in payloads cannot be edited",
    "Los payloads predefinidos no se pueden eliminar": "Built-in payloads cannot be deleted",
    "Sesión no encontrada": "Session not found",
    "Reporte no encontrado": "Report not found",
    "Sin instantáneas antes/después para este reporte": "No before/after snapshots are available for this report",
    "session_id inválido": "Invalid session_id",
    "PCAP no disponible para esta sesión": "No PCAP is available for this session",
    "Bag no disponible para esta sesión": "No bag is available for this session",
    "Sin logs para esta sesión (expirado o no ejecutado)": "No logs are available for this session (expired or not run)",
    "No se pudo comprobar el target (worker no disponible)": "Could not check the target (worker unavailable)",
    "filename inválido": "Invalid filename",
    "Fichero no encontrado (vuelve a subirlo)": "File not found (upload it again)",
    "El .bag.tar.gz no contiene ningún .db3": "The .bag.tar.gz archive contains no .db3 files",
    "El .db3 descomprimido supera el límite de subida": "Uncompressed .db3 exceeds the upload limit",
    "El rosbag2 descomprimido supera el límite de subida": "Uncompressed rosbag2 exceeds the upload limit",
    "Sesión o reporte no encontrado": "Session or report not found",
    "No se pudo extraer el .db3 del .bag.tar.gz": "Could not extract a .db3 file from the .bag.tar.gz archive",
    "No se pudo leer el .bag.tar.gz (archivo corrupto)": "Could not read the .bag.tar.gz archive (corrupt file)",
    "target_id requerido para playback de un bag ROS 1": "target_id is required to play back a ROS 1 bag",
    "Job no encontrado": "Job not found",
    "Versión ROS del target desconocida (relanza recon)": "Unknown ROS version for target (run reconnaissance again)",
    "Target sin master_uri (relanza recon)": "Target has no master_uri (run reconnaissance again)",
    "Este módulo no capturó estado para deshacer": "This module did not capture state to revert",
    "cidr requerido (IP única o CIDR)": "cidr is required (single IP or CIDR)",
    "red demasiado grande": "Network is too large",
    "no puede estar vacío": "must not be empty",
    "Fichero demasiado grande": "File is too large",
    "Formato no soportado": "Unsupported format",
    "Scan no encontrado": "Scan not found",
    "Redis no disponible": "Redis unavailable",
    "Este ataque ya se ha revertido": "This operation has already been reverted",
}

_API_ERROR_PREFIXES = (
    (re.compile(r"^topic inválido: (.*)$"), "Invalid topic: {value}"),
    (re.compile(r"^message_type inválido \(pkg/Type o pkg/msg/Type\): (.*)$"), "Invalid message_type (expected pkg/Type or pkg/msg/Type): {value}"),
    (re.compile(r"^duration_seconds debe estar entre (\d+) y (\d+)$"), "duration_seconds must be between {value} and {value2}"),
    (re.compile(r"^El archivo supera el límite de (\d+) entradas$"), "Archive exceeds the {value}-entry limit"),
    (re.compile(r"^El rosbag2 supera el límite de (\d+) segmentos$"), "rosbag2 exceeds the {value}-segment limit"),
    (re.compile(r"^El \.db3 descomprimido supera el límite de subida$"), "Uncompressed .db3 exceeds the upload limit"),
    (re.compile(r"^No se pudo leer el \.bag\.tar\.gz \(archivo corrupto\)$"), "Could not read the .bag.tar.gz archive (corrupt file)"),
    (re.compile(r"^El rosbag2 descomprimido supera el límite de subida$"), "Uncompressed rosbag2 exceeds the upload limit"),
    (re.compile(r"^Formato no soportado \(usa (.*)\)$"), "Unsupported format (use {value})"),
    (re.compile(r"^No se pudo despachar la tarea: (.*)$"), "Could not dispatch the task: {value}"),
    (re.compile(r"^El worker no respondió a tiempo: (.*)$"), "Worker timed out: {value}"),
    (re.compile(r"^El modo vigilancia admite como máximo (\d+) targets\.$"), "Watch mode supports at most {value} targets."),
    (re.compile(r"^Máximo de (\d+) scans simultáneos; espera a que termine alguno$"), "Maximum of {value} concurrent scans reached; wait for one to finish"),
    (re.compile(r"^El revert falló en el worker: (.*)\. El estado puede no haberse restaurado — reintenta\.$"), "Worker revert failed: {value}. State may not have been restored — try again."),
    (re.compile(r"^El revert falló en el worker: (.*)$"), "Worker revert failed: {value}"),
    (re.compile(r"^cidr inválido: (.*)$"), "Invalid cidr: {value}"),
    (re.compile(r"^red demasiado grande \(/(\d+), mínimo /(\d+)\) — la herramienta está pensada para LAN/lab, no para escanear segmentos completos$"), "Network is too large (/{value}, minimum /{value2}); this tool is intended for LANs/labs, not for scanning entire network segments"),
    (re.compile(r"^Target fuera del scope de red autorizado: (.*)$"), "Target is outside the authorized network scope: {value}"),
    (re.compile(r"^Red fuera del scope autorizado: (.*)$"), "Network is outside the authorized scope: {value}"),
)
_API_ERROR_PREFIXES_EN_ES = (
    (re.compile(r"^Unknown module: '(.*)'\. Available modules: (.*)$"), "Módulo desconocido: '{value}'. Módulos disponibles: {value2}"),
    (re.compile(r"^Network is too large \(/(\d+), minimum /(\d+)\); this tool is intended for LANs/labs, not for scanning entire network segments$"), "Red demasiado grande (/{value}, mínimo /{value2}); la herramienta está pensada para LAN/lab, no para escanear segmentos completos"),
    (re.compile(r"^Missing required parameters for '(.*)': (.*)$"), "Faltan parámetros obligatorios para '{value}': {value2}"),
    (re.compile(r"^Insufficient disk space to accept the upload \((\d+) MB free\)\. Free up space or wait for the retention sweep and try again\.$"), "Espacio en disco insuficiente para aceptar la subida ({value} MB libres). Libera espacio o espera al barrido de retención y vuelve a intentarlo."),
    (re.compile(r"^Archive exceeds the (\d+)-entry limit$"), "El archivo supera el límite de {value} entradas"),
    (re.compile(r"^rosbag2 exceeds the (\d+)-segment limit$"), "El rosbag2 supera el límite de {value} segmentos"),
    (re.compile(r"^Watch mode supports at most (\d+) targets\.$"), "El modo vigilancia admite como máximo {value} targets."),
    (re.compile(r"^Target already has (\d+) active sessions \(limit (\d+)\); wait for one to finish before running full reconnaissance$"), "El target ya tiene {value} sesiones activas (cupo {value2}); espera a que termine alguna antes del reconocimiento completo"),
    (re.compile(r"^Module '(.*)' requires a ROS 1/ROS 2 target; this target has no detected ROS version or graph\. Run reconnaissance first\.$"), "El módulo '{value}' requiere un target ROS 1/ROS 2; este target no tiene versión ni grafo ROS detectados. Ejecuta recon primero."),
    (re.compile(r"^Maximum of (\d+) concurrent sessions against this target; wait for one to finish$"), "Máximo de {value} sesiones simultáneas contra este target; espera a que termine alguna"),
    (re.compile(r"^Worker revert failed: (.*): (.*)\. State may not have been restored; try again\.$"), "El revert falló en el worker: {value}: {value2}. El estado puede no haberse restaurado — reintenta."),
    (re.compile(r"^Maximum of (\d+) concurrent scans reached; wait for one to finish$"), "Máximo de {value} scans simultáneos; espera a que termine alguno"),
    (re.compile(r"^Unknown playbook: (.*)$"), "Playbook desconocido: {value}"),
    (re.compile(r"^Step (\d+): module is missing$"), "Paso {value}: falta el módulo"),
    (re.compile(r"^Step (\d+): unknown module «(.*)»$"), "Paso {value}: módulo desconocido «{value2}»"),
    (re.compile(r"^Step (\d+): 'params' must be an object$"), "Paso {value}: 'params' debe ser un objeto"),
    (re.compile(r"^Step (\d+): invalid condition (.*)$"), "Paso {value}: condición no válida {value2}"),
    (re.compile(r"^Module '(.*)' has physical risk N(\d+) \(it may interfere with, move, or damage the robot\) — explicit confirm_risk=true is required to launch it\.$"), "El módulo '{value}' tiene riesgo físico N{value2} (puede interferir con el robot, moverlo o dañarlo) — requiere confirm_risk=true explícito para lanzarse."),
)
_API_ERROR_ES = {english: spanish for spanish, english in _API_ERROR_EN.items()}
_API_ERROR_ES["already reverted"] = "ya revertido"
_API_ERROR_ES["A playbook must contain at least one step"] = "El playbook necesita al menos un paso"
_API_ERROR_ES["Playbook not found (built-in playbooks cannot be edited)"] = "Playbook no encontrado (los predefinidos no son editables)"
_API_ERROR_ES["Playbook not found (built-in playbooks cannot be deleted)"] = "Playbook no encontrado (los predefinidos no se pueden borrar)"
_API_ERROR_ES["must not be empty"] = "no puede estar vacío"
_API_ERROR_ES["Module catalog is not available yet: workers are starting or are unreachable. Try again in a few seconds."] = (
    "Catálogo de módulos no disponible todavía: los workers se están iniciando o no son accesibles. Reintenta en unos segundos."
)


def localize_api_detail(detail: Any, lang: str | None) -> Any:
    """Translate application-authored API errors while preserving other details."""
    if not isinstance(detail, str):
        return detail
    if language(lang) == "es":
        messages, patterns = _API_ERROR_ES, _API_ERROR_PREFIXES_EN_ES
    else:
        messages, patterns = _API_ERROR_EN, _API_ERROR_PREFIXES
    while detail not in messages and detail.startswith("Value error, "):
        detail = detail.removeprefix("Value error, ")
    if detail in messages:
        return messages[detail]
    for pattern, template in patterns:
        match = pattern.match(detail)
        if match:
            values = match.groups()
            return template.format(value=values[0], value2=values[1] if len(values) > 1 else "")
    return detail
