"""Render the provisioned Grafana dashboards as one Kubernetes ConfigMap."""
import json

PROM = {"type": "prometheus", "uid": "prom"}
LOKI = {"type": "loki", "uid": "loki"}
SERVICES = "frontend,backend,db,tts,test-console"
LOG_GROUPS = (
    ("Frontend", "frontend"), ("Backend", "backend"), ("TTS", "tts"),
    ("Database", "db"), ("Test Console", "test-console"),
)
NAMES = {"overview": "Application", "logs": "Logs"}
LEVELS = "trace|debug|info|warn|error|critical|fatal"
HEALTH_STATES = {
    "1": {"text": "OK", "color": "#1d6e43"},
    "0": {"text": "Down", "color": "#a32d3a"},
    "-1": {"text": "Unknown", "color": "#805600"},
    "2": {"text": "Off", "color": "#495464"},
}


def variable(name, query, default, kind="custom"):
    result = dict(name=name, type=kind, query=query, current=dict(text=default, value=default))
    if kind == "query":
        result.update(datasource=PROM, refresh=2)
    if default == "All":
        result.update(includeAll=True, allValue=".*", current=dict(text="All", value="$__all"))
    return result


class Dashboard:
    def __init__(self, name, variables=()):
        self.panels = []
        self.y = 0
        self.data = dict(uid="loto-" + name, title="LotoTet / " + NAMES[name], schemaVersion=39,
                         refresh="30s", time={"from": "now-1h", "to": "now"},
                         templating=dict(list=variables), panels=self.panels,
                         links=[dict(type="link", title=title, url="/d/loto-" + key,
                                      keepTime=True, includeVars=False)
                                for key, title in NAMES.items() if key != name])

    def row(self, title):
        self.panels.append(dict(id=len(self.panels)+1, title=title, type="row", collapsed=False,
                                panels=[], gridPos=dict(x=0, y=self.y, w=24, h=1)))
        self.y += 1

    def panel(self, title, queries, kind="timeseries", unit="short", width=12, legend="{{service}}", height=9):
        ds = LOKI if kind == "logs" else PROM
        if isinstance(queries, str):
            queries = [(legend, queries)]
        last = self.panels[-1]["gridPos"] if self.panels else None
        x = last["x"] + last["w"] if last and last["y"] == self.y else 0
        defaults = dict(unit=unit, noValue="Unknown")
        options = {}
        targets = [dict(refId=chr(65+i), datasource=ds, expr=expr, legendFormat=label,
                         instant=False, range=True)
                   for i, (label, expr) in enumerate(queries)]
        model = dict(id=len(self.panels)+1, title=title, datasource=ds,
                     type=kind, targets=targets, options=options,
                     fieldConfig=dict(defaults=defaults, overrides=[]),
                     gridPos=dict(x=x, y=self.y, w=width, h=height))
        self.panels.append(model)
        if x + width == 24:
            self.y += height

    def health_canvas(self, groups, width=24, height=10):
        elements = []
        targets = []
        tile = 52
        gap = 8
        step = tile + gap
        row_step = tile + 30

        def text(name, label, left, top, width, height, field=None, fixed_color=None, size=12):
            item = dict(type="text", name=name, placement=dict(left=left, top=top, width=width, height=height),
                        constraint=dict(horizontal="left", vertical="top"),
                        config=dict(text=dict(mode="fixed", fixed=label), align="center", valign="middle",
                                    size=size, color=dict(fixed="text")))
            if field or fixed_color:
                item["config"]["color"]["fixed"] = "#ffffff"
                item["background"] = dict(color=dict(fixed=fixed_color or HEALTH_STATES["-1"]["color"]))
                if field:
                    item["background"]["color"]["field"] = field
            return item

        for row, column, group, checks in groups:
            y = 8 + row * row_step
            heading = "Console" if group == "Test Console" else group
            elements.append(text(group, heading, 12 + column * step, y, len(checks) * step - gap, 20))
            for offset, (label, expr) in enumerate(checks):
                field = f"{group} · {label}"
                targets.append(dict(refId=chr(65+len(targets)), datasource=PROM,
                                    expr=expr, legendFormat=field, instant=True, range=False))
                elements.append(text(field, label, 12 + (column+offset)*step, y+22, tile, tile, field=field))
        for col, style in enumerate(HEALTH_STATES.values()):
            elements.append(text("Legend · " + style["text"], style["text"],
                                 12 + col * step, 12 + 2 * row_step, tile, 21, fixed_color=style["color"], size=10))

        self.panels.append(dict(id=len(self.panels)+1, title="Health checks", type="canvas", datasource=PROM,
                                pluginVersion="13.4.1", targets=targets,
                                fieldConfig=dict(defaults=dict(noValue="Unknown", color=dict(mode="thresholds"),
                                                                mappings=[dict(type="value", options=HEALTH_STATES)]),
                                                 overrides=[]),
                                options=dict(inlineEditing=False, panZoom=True, zoomToContent=True,
                                             root=dict(type="frame", name="Health", elements=elements)),
                                gridPos=dict(x=0, y=self.y, w=width, h=height)))
        if width == 24:
            self.y += height


def health(expr):
    return f"({expr}) or on() vector(-1)"


def operator(*checks):
    names = "|".join(checks)
    signals = f'max by(check) (loto_operator_success{{check=~"{names}"}} and on(job,instance) (up{{job="probes"}} == 1))'
    # A failed observed check takes precedence over a missing sibling.
    return health(f"(min({signals}) == 0) or (min({signals}) and (count({signals}) == {len(checks)}))")


def probe(metric):
    return f'max({metric} and on(job,instance) (up{{job="probes"}} == 1))'


def selected_service(labelled_vector, selector):
    match = f'label_replace({labelled_vector}, "selected", "yes", "service", "^({selector})$")'
    return f'({match} and on(selected) label_replace(vector(1), "selected", "yes", "__name__", ".*"))'


def headlamp_health():
    # The Headlamp Deployment readiness probe already checks HTTP GET /.
    def replicas(metric):
        selector = '{job="kube-state",namespace="kube-system",deployment="headlamp"}'
        return f'max({metric}{selector} and on(job,instance) (up{{job="kube-state"}} == 1))'

    desired = replicas("kube_deployment_spec_replicas")
    ready = replicas("kube_deployment_status_replicas_ready")
    return health(f'(vector(2) and on() ({desired} == 0)) or (({ready} >= bool {desired}) and ({desired} > 0))')


def application():
    variables = [variable("service", SERVICES, "All"),
                 variable("pod", 'label_values(loto:pod{service=~"${service:regex}"}, pod)', "All", "query")]
    board = Dashboard("overview", variables)
    panel = board.panel
    svc = 'namespace="loto",service=~"${service:regex}"'
    selected = svc + ',pod=~"${pod:regex}"'
    identity = " * on(namespace,pod) group_left(service) loto:pod{" + selected + "}"

    def aggregate(expr):
        return "sum by(service) (" + expr + identity + ")"

    def service_probe(service):
        return probe(f'loto_health_success{{namespace="loto",service="{service}"}}')

    console_desired = 'max(loto:desired{namespace="loto",service="test-console"} and on() (up{job="kube-state"} == 1))'
    board.row("1 · Health — all services")
    board.health_canvas([
        (0, 0, "Frontend", [
            ("Gateway", health(service_probe("frontend"))),
            ("Admin", operator("Admin", "Admin JS")),
            ("Player", operator("Player", "Player JS")),
            ("TV", operator("TV", "TV JS")),
            ("Socket.IO", operator("Socket[.]IO JS", "Engine[.]IO handshake")),
        ]),
        (1, 0, "Backend", [
            ("API health", health(service_probe("backend"))),
            ("DB ready", health(probe("loto_backend_ready"))),
        ]),
        (1, 2, "Database", [
            ("SQLite", health('max(loto_db_ready{job="loto",namespace="loto",service="db"} and on(job,instance) (up{job="loto"} == 1))')),
        ]),
        (1, 3, "TTS", [("Health", health(service_probe("tts")))]),
        (1, 4, "Test Console", [
            ("Health", health(f'(vector(2) and ({console_desired} == 0)) or ({service_probe("test-console")} and ({console_desired} > 0))')),
        ]),
        (1, 5, "Headlamp", [("Ready", headlamp_health())]),
    ], width=10)
    panel("Container restarts · 15m",
          aggregate('increase(kube_pod_container_status_restarts_total{namespace="loto"}[15m])'),
          width=14, height=10)
    board.row("2 · Traffic — probes and metrics scrapes excluded from HTTP request rates")
    http = '__name__=~"(loto_)?http_requests_total",path!~"/(health|ready|metrics)",' + selected

    def rate(selector):
        return "sum by(service) (rate(" + selector + "[5m]))"

    requests = rate("{" + http + "}")
    errors = rate("{" + http + ',status=~"5.."}')
    panel("HTTP requests", requests, unit="reqps")
    panel("HTTP 5xx", errors + " or (0 * " + requests + ")", unit="reqps")
    panel("Mean HTTP duration · active requests only",
          rate("loto_http_request_duration_ms_sum{" + selected + "}") + " / (" +
          rate("loto_http_request_duration_ms_count{" + selected + "}") + " > 0)", unit="ms")
    panel("Backend Socket.IO", [
        ("Active", "sum(loto_socket_connections_current{" + selected + "})"),
        ("New · 5m", "sum(increase(loto_socket_connections_total{" + selected + "}[5m]))")])
    board.row("3 · Resources — selected pods summed by service")
    for resource, usage, unit in [
        ("cpu", 'rate(container_cpu_usage_seconds_total{namespace="loto",container!="",container!="POD"}[5m])', "cores"),
        ("memory", 'container_memory_working_set_bytes{namespace="loto",container!="",container!="POD"}', "bytes")
    ]:
        queries = [("{{service}} used", aggregate(usage))]
        for bound in ("requests", "limits"):
            queries.append(("{{service}} " + bound, aggregate(
                'kube_pod_container_resource_' + bound + '{namespace="loto",resource="' + resource + '"}')))
        panel("CPU" if resource == "cpu" else "Memory working set", queries, unit=unit)
    panel("OOM events · 15m / last termination", [
        ("{{service}} events", aggregate('increase(container_oom_events_total{namespace="loto",container!="",container!="POD"}[15m])')),
        ("{{service}} last termination", aggregate(
            'kube_pod_container_status_last_terminated_reason{namespace="loto",reason="OOMKilled"}'))], width=24)
    return board.data


def logs():
    # Each current group maps to one stable service, including all its pods.
    texts, values = zip(*LOG_GROUPS)
    groups = dict(name="group", type="custom", label="Component", multi=True,
                  includeAll=False, query=",".join(f"{text} : {value}" for text, value in LOG_GROUPS),
                  current=dict(text=list(texts), value=list(values)),
                  options=[dict(text=text, value=value, selected=True) for text, value in LOG_GROUPS])
    # A repeat over the visible picker would follow click/URL order. Use a
    # hidden, ranked inventory filtered by the picker instead.
    rows = []
    for rank, (text, value) in enumerate(LOG_GROUPS, start=1):
        label = f'label_replace(vector({rank}), "service", "{value}", "__name__", ".*")'
        rows.append(f'label_replace({label}, "title", "{text}", "__name__", ".*")')
    ordered = selected_service("(" + " or ".join(rows) + ")", "${group:regex}")
    repeat = variable("ordered_component", f"query_result(sort({ordered}))", "All", "query")
    repeat.update(hide=2, sort=0, regex=r'/(?:service="(?<value>[^"]+)"|title="(?<text>[^"]+)")/g')
    scope = 'namespace="loto",service=~"${group:regex}"'

    def log_var(name, selector):
        result = variable(name, f'label_values({{{selector}}}, {name})', "All", "query")
        result.update(datasource=LOKI, label=name.capitalize())
        return result

    pod = log_var("pod", scope)
    scope += ',pod=~"${pod:regex}"'
    container = log_var("container", scope)
    scope += ',container=~"${container:regex}"'
    level = log_var("level", scope + f',level=~"{LEVELS}"')
    board = Dashboard("logs", [groups, pod, container, level, repeat])
    panel_scope = scope.replace("${group:regex}", "${ordered_component:regex}")
    board.panel("${ordered_component:text} logs", "{" + panel_scope + ',level=~"${level:regex}"}',
                "logs", width=24)
    board.panels[-1].update(repeat="ordered_component", repeatDirection="v")
    board.panels[-1]["gridPos"]["h"] = 10
    # Grafana Logs opens at the bottom when displaying oldest → newest.
    board.panels[-1]["options"].update(showLabels=True, enableLogDetails=True, sortOrder="Ascending")
    return board.data


if __name__ == "__main__":
    dashboards = [application(), logs()]
    print(json.dumps(dict(apiVersion="v1", kind="ConfigMap", metadata=dict(name="grafana-dashboard-lototet"),
                          data={d["uid"] + ".json": json.dumps(d) for d in dashboards})))
