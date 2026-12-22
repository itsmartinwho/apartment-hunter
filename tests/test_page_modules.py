"""The page's own modules: their node tests, and the lists they share with Python."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from apartment_hunter import criteria

ROOT = Path(__file__).parent.parent
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed, so the page modules cannot run")


def test_node_tests_pass():
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.mjs"))
    assert files
    result = subprocess.run([NODE, "--test", *files], cwd=ROOT, capture_output=True, text=True, timeout=300)
    assert result.returncode == 0, result.stdout[-6000:] + result.stderr[-2000:]


def test_page_and_server_agree_on_criteria_and_amenities():
    module = (ROOT / "apartment_hunter" / "static" / "js" / "rank.js").as_uri()
    script = (f"import * as r from '{module}';"
              "console.log(JSON.stringify([r.DEFAULT_WEIGHTS, r.GROUPS, r.AMENITY_LABELS]));")
    result = subprocess.run([NODE, "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
    weights, groups, amenities = json.loads(result.stdout)
    assert weights == criteria.DEFAULT_WEIGHTS
    assert {cid: g["id"] for g in groups for cid in g["criteria"]} == {c["id"]: c["group"] for c in criteria.CRITERIA}
    assert amenities == {key: value["label"] for key, value in criteria.AMENITIES.items()}
