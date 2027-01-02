import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

os.environ.setdefault("NODE_IP", "127.0.0.1")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import probes


class ProbeChecks(unittest.TestCase):
    def assert_db_probe(self, result, expected):
        with patch.object(probes, "query", return_value=result) as query:
            metric, check = next(
                (metric, check) for metric, check in probes.checks()
                if 'service="db"' in metric
            )
            self.assertEqual(probes.run((metric, check)), metric + f" {expected}\n")
            query.assert_called_once_with("prom", 'up{job="loto",service="db"}')

    def test_database_health_uses_the_authorized_prometheus_scrape_path(self):
        self.assert_db_probe([{"value": [0, "1"]}], 1)

    def test_database_failure_is_not_reported_healthy(self):
        self.assert_db_probe([{"value": [0, "0"]}], 0)
        self.assert_db_probe([], 0)


if __name__ == "__main__":
    unittest.main()
