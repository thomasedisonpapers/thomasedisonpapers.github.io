"""The host's publish task carries on past a publish that left some documents out (reported 8 December)."""
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "host" / "publish-to-site.ps1"


def _step(folder: Path, exit_code: int) -> tuple[str, str]:
    """Runs the script's own Invoke-Step on a program that exits with `exit_code`; returns its output and log."""
    shell = shutil.which("pwsh") or shutil.which("powershell")
    if not shell:
        pytest.skip("PowerShell is required")
    text = SCRIPT.read_text(encoding="utf-8")
    helpers = text[text.index("function Write-Log"):text.index("$PublishIncomplete = 3") + len("$PublishIncomplete = 3")]
    log = folder / f"publish-{exit_code}.log"
    program = (f"$ErrorActionPreference = 'Stop'\n$Log = '{log}'\n{helpers}\n"
               f"Invoke-Step 'publishing' '{sys.executable}' @('-c', 'raise SystemExit({exit_code})') @($PublishIncomplete)\n"
               "'carried on'")
    result = subprocess.run([shell, "-NoProfile", "-NonInteractive", "-Command", program],
                            capture_output=True, text=True, timeout=60)
    return result.stdout, log.read_text(encoding="utf-8-sig") if log.exists() else ""


@pytest.fixture(scope="module")
def incomplete(tmp_path_factory):
    return _step(tmp_path_factory.mktemp("incomplete"), 3)


@pytest.fixture(scope="module")
def crashed(tmp_path_factory):
    return _step(tmp_path_factory.mktemp("crashed"), 1)


def test_a_publish_that_left_documents_out_lets_the_upload_go_ahead(incomplete):
    assert "carried on" in incomplete[0]


def test_a_publish_that_left_documents_out_is_logged_as_a_warning(incomplete):
    assert "WARNING: publishing finished incomplete" in incomplete[1]


def test_a_publish_that_crashed_still_stops_the_run(crashed):
    assert "carried on" not in crashed[0]
