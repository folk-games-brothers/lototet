import unittest

from dashboards import application, logs


class DashboardContract(unittest.TestCase):
    def test_application_is_one_page_with_grouped_health(self):
        board = application()
        panels = board["panels"]
        self.assertEqual([p["title"][0] for p in panels if p["type"] == "row"], ["1", "2", "3"])
        grids = [p for p in panels if p["type"] == "canvas"]
        self.assertEqual(len(grids), 1)
        panel = grids[0]
        self.assertTrue(panel["options"]["panZoom"])
        self.assertTrue(panel["options"]["zoomToContent"])
        restarts = [p for p in panels if p["title"] == "Container restarts · 15m"]
        self.assertEqual(len(restarts), 1)
        health_pos, restart_pos = panel["gridPos"], restarts[0]["gridPos"]
        self.assertEqual(restart_pos["x"], health_pos["x"] + health_pos["w"])
        self.assertEqual(restart_pos["y"], health_pos["y"])
        self.assertEqual(restart_pos["h"], health_pos["h"])
        self.assertGreater(restart_pos["w"], health_pos["w"])
        self.assertEqual({m["text"] for m in panel["fieldConfig"]["defaults"]["mappings"][0]["options"].values()},
                         {"Unknown", "Down", "OK", "Off"})
        self.assertEqual(len(panel["targets"]), 11)
        self.assertTrue(all(t["instant"] and not t["range"] for t in panel["targets"]))
        self.assertTrue(all("${" not in t["expr"] for t in panel["targets"]))
        self.assertIn("${service:regex}", restarts[0]["targets"][0]["expr"])
        tiles = [el for el in panel["options"]["root"]["elements"]
                 if el.get("background", {}).get("color", {}).get("field")]
        self.assertEqual([el["background"]["color"]["field"] for el in tiles],
                         [t["legendFormat"] for t in panel["targets"]])
        self.assertTrue(all(el["placement"]["width"] == el["placement"]["height"] for el in tiles))
        self.assertEqual(len({(el["placement"]["left"], el["placement"]["top"]) for el in tiles}), 11)
        headlamp = next(t for t in panel["targets"] if t["legendFormat"] == "Headlamp · Ready")
        self.assertIn('namespace="kube-system",deployment="headlamp"', headlamp["expr"])
        self.assertIn("kube_deployment_spec_replicas", headlamp["expr"])
        self.assertIn("kube_deployment_status_replicas_ready", headlamp["expr"])
        self.assertNotIn("logs", {p["type"] for p in panels})

    def test_logs_repeat_by_explicit_groups_and_level_options_use_the_current_scope(self):
        board = logs()
        variables = {v["name"]: v for v in board["templating"]["list"]}
        self.assertEqual(set(variables), {"group", "pod", "container", "level", "ordered_component"})
        group = variables["group"]
        self.assertFalse(group["includeAll"])
        self.assertTrue(group["multi"])
        order = ["frontend", "backend", "tts", "db", "test-console"]
        self.assertEqual(group["current"]["value"], order)
        self.assertEqual([option["value"] for option in group["options"]], order)
        self.assertTrue(all(option["selected"] for option in group["options"]))
        for name in ("pod", "container", "level"):
            self.assertEqual(variables[name]["allValue"], ".*")
            self.assertEqual(variables[name]["current"]["value"], "$__all")
        self.assertEqual(board["panels"][0]["repeat"], "ordered_component")
        self.assertEqual(board["panels"][0]["options"]["sortOrder"], "Ascending")
        repeat = variables["ordered_component"]
        self.assertEqual(repeat["hide"], 2)
        self.assertIn("query_result(sort(", repeat["query"])
        self.assertIn("${group:regex}", repeat["query"])
        expr = board["panels"][0]["targets"][0]["expr"]
        for name in ("ordered_component", "pod", "container", "level"):
            self.assertIn("${" + name + ":regex}", expr)
        level_query = variables["level"]["query"]
        self.assertIn('level=~"trace|debug|info|warn|error|critical|fatal"', level_query)
        self.assertNotIn("unknown", level_query)

    def test_grid_bounds_and_navigation(self):
        boards = [application(), logs()]
        self.assertEqual({b["uid"] for b in boards}, {"loto-overview", "loto-logs"})
        urls = {"/d/" + board["uid"] for board in boards}
        for board in boards:
            self.assertEqual({link["url"] for link in board["links"]}, urls - {"/d/" + board["uid"]})
            self.assertTrue(all(link["keepTime"] and not link["includeVars"] for link in board["links"]))
            occupied = set()
            for panel in board["panels"]:
                g = panel["gridPos"]
                self.assertLessEqual(g["x"] + g["w"], 24, panel["title"])
                tiles = {(x, y) for x in range(g["x"], g["x"] + g["w"]) for y in range(g["y"], g["y"] + g["h"])}
                self.assertFalse(occupied & tiles, panel["title"])
                occupied.update(tiles)
