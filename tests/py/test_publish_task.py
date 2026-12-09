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


def _rebuild(folder: Path, before: str, after: str, token: bool, api: str) -> str:
    """Runs the script's own Request-SiteRebuild; returns its log."""
    shell = shutil.which("powershell") or shutil.which("pwsh")
    if not shell:
        pytest.skip("PowerShell is required")
    text = SCRIPT.read_text(encoding="utf-8")
    helpers = text[text.index("function Write-Log"):text.index("$PublishIncomplete = 3")]
    log, saved = folder / "publish.log", folder / "github-dispatch.token"
    setup = (f"'test-token' | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString | "
             f"Set-Content -LiteralPath '{saved}'\n" if token else "")
    program = (f"$ErrorActionPreference = 'Stop'\n$Log = '{log}'\n$DispatchToken = '{saved}'\n"
               f"$SiteRepo = 'org/site'\n$GitHubApi = '{api}'\n{setup}{helpers}\n"
               f"Request-SiteRebuild '{before}' '{after}'\n")
    subprocess.run([shell, "-NoProfile", "-NonInteractive", "-Command", program], capture_output=True, text=True, timeout=60)
    return log.read_text(encoding="utf-8-sig") if log.exists() else ""


@pytest.fixture
def github():
    """A stand-in for GitHub's API that records each request it receives."""
    import http.server
    import threading
    received = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"])).decode()
            received.append((self.path, self.headers["Authorization"], body))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", received
    server.shutdown()


def test_a_publish_that_changed_the_dataset_asks_the_site_to_rebuild(tmp_path, github):
    api, received = github
    _rebuild(tmp_path, "aaa", "bbb", True, api)
    assert received == [("/repos/org/site/dispatches", "Bearer test-token", '{"event_type":"archive-published"}')]


def test_a_publish_that_changed_nothing_does_not_ask_for_a_rebuild(tmp_path, github):
    api, received = github
    _rebuild(tmp_path, "aaa", "aaa", True, api)
    assert received == []


def test_without_a_saved_token_the_run_leaves_the_rebuild_to_the_schedule(tmp_path, github):
    api, _ = github
    assert "no GitHub token saved" in _rebuild(tmp_path, "aaa", "bbb", False, api)


def test_an_unreachable_github_is_logged_as_a_warning_without_stopping_the_run(tmp_path):
    assert "WARNING: could not ask the site to rebuild" in _rebuild(tmp_path, "aaa", "bbb", True, "http://127.0.0.1:9")


def test_the_token_never_reaches_the_log(tmp_path):
    assert "test-token" not in _rebuild(tmp_path, "aaa", "bbb", True, "http://127.0.0.1:9")
