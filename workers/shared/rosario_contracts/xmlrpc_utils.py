"""ServerProxy with an explicit socket timeout.

`xmlrpc.client.ServerProxy` does not accept a `timeout` keyword; by default, the underlying socket blocks indefinitely. If a target drops the SYN (firewall) or does not respond, an XML-RPC call without a timeout leaves the worker process stuck until the external stale-session reaper (`stale_session_seconds`, 600s) revokes it, effectively exhausting Celery concurrency if several calls hang at once. This helper bounds the wait to the specified timeout."""
from __future__ import annotations

import http.client
import xmlrpc.client

# 15s is a reasonable timeout for a real XML-RPC call to a live rosmaster/slave
# (lightweight metadata: getSystemState, getParam...) and is far below the
# 600s stale-session reaper timeout for a dead/firewalled target.
DEFAULT_TIMEOUT_SECONDS = 15.0


class _TimeoutTransport(xmlrpc.client.Transport):
    def __init__(self, timeout: float, use_datetime=False, use_builtin_types=False):
        super().__init__(use_datetime=use_datetime, use_builtin_types=use_builtin_types)
        self._timeout = timeout

    def make_connection(self, host):
        chost, self._extra_headers, _x509 = self.get_host_info(host)
        return http.client.HTTPConnection(chost, timeout=self._timeout)


def xmlrpc_proxy(uri: str, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> xmlrpc.client.ServerProxy:
    """`xmlrpc.client.ServerProxy(uri)` with a bounded socket timeout."""
    return xmlrpc.client.ServerProxy(uri, transport=_TimeoutTransport(timeout))
