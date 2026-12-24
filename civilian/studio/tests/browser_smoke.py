"""Optional browser smoke test. Requires playwright and Chromium."""

import json
import os
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from civilian.maintenance_ledger import initialize, append
from civilian.studio.server import StudioServer, StudioHandler


def main():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        ledger = folder / "ledger.json"
        first = initialize(ledger,"synthetic")
        receipt = append(ledger,{"record_id":"r1","recorded_at":"2026-12-24T06:00:00Z",
           "event_type":"asset_registered","data":{"asset_id":"test-asset","asset_model":"Training"}},
           expected_head=first["head"])
        (folder / "artifact.txt").write_bytes(b"abc")
        with StudioServer(("127.0.0.1",0),StudioHandler) as server:
            thread = threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                with sync_playwright() as p:
                    kwargs={"headless":True}
                    if os.environ.get("CHROMIUM_PATH"):
                        kwargs["executable_path"]=os.environ["CHROMIUM_PATH"]
                    browser=p.chromium.launch(**kwargs)
                    page=browser.new_page(viewport={"width":1440,"height":900},accept_downloads=True)
                    errors=[]
                    page.on("pageerror",lambda err:errors.append(str(err)))
                    page.goto(f"http://127.0.0.1:{server.server_address[1]}/")
                    expect(page.locator("#bStatus")).to_have_text("FORMAT COMPLETE")
                    page.locator("#scenario").select_option("missing")
                    page.locator("#runBench").click()
                    expect(page.locator("#bMissing")).to_have_text("3 / 0")
                    with page.expect_download() as info:
                        page.locator("#exportBench").click()
                    payload=json.loads(Path(info.value.path()).read_text())
                    assert payload["result"]["status"] == "DOCUMENT_ISSUES"
                    page.locator('[data-page="lab"]').click()
                    page.locator("#stepWorld").click()
                    expect(page.locator("#wTick")).to_have_text("1")
                    page.locator("#speed").select_option("250")
                    page.locator("#playWorld").click()
                    expect(page.locator("#worldState")).to_have_text("RUNNING")
                    page.wait_for_timeout(700)
                    page.locator("#playWorld").click()
                    assert int(page.locator("#wTick").inner_text())>=2
                    page.locator("#resetWorld").click()
                    expect(page.locator("#wTick")).to_have_text("0")
                    page.locator("#stepWorld").click()
                    with page.expect_download() as info:
                        page.locator("#exportWorld").click()
                    payload=json.loads(Path(info.value.path()).read_text())
                    assert payload["schema"]=="neuroswarm.virtual-experiment.v1"
                    assert payload["ticks"]==1 and len(payload["initial_sha256"])==64
                    experiment_file=folder/"experiment.json"
                    experiment_file.write_text(json.dumps(payload))
                    page.locator("#resetWorld").click()
                    page.locator("#worldReceipt").set_input_files(str(experiment_file))
                    page.locator("#importWorld").click()
                    expect(page.locator("#replayResult")).to_contain_text("Replay matched")
                    expect(page.locator("#wTick")).to_have_text("1")
                    page.locator("#experimentName").fill("Baseline run")
                    page.locator("#saveExperiment").click()
                    expect(page.locator("#archiveCount")).to_have_text("1 / 25")
                    page.locator("#stepWorld").click()
                    page.locator("#experimentName").fill("Second run")
                    page.locator("#saveExperiment").click()
                    expect(page.locator("#archiveCount")).to_have_text("2 / 25")
                    # The browser archive must survive a full page reload.
                    page.reload()
                    page.locator('[data-page="lab"]').click()
                    expect(page.locator("#archiveCount")).to_have_text("2 / 25")
                    page.locator("#compareA").select_option(label="Baseline run")
                    page.locator("#compareB").select_option(label="Second run")
                    page.locator("#compareRuns").click()
                    expect(page.locator("#comparePanel")).to_be_visible()
                    expect(page.locator("#compareRows")).to_contain_text("Replay check")
                    page.get_by_role("row").filter(has_text="Baseline run").get_by_role("button",name="Open").click()
                    expect(page.locator("#wTick")).to_have_text("1")
                    page.once("dialog",lambda dialog:dialog.accept())
                    page.get_by_role("row").filter(has_text="Second run").get_by_role("button",name="Delete").click()
                    expect(page.locator("#archiveCount")).to_have_text("1 / 25")
                    if os.environ.get("STUDIO_SCREENSHOT"):
                        page.evaluate("window.scrollTo(0, 0)")
                        page.screenshot(path=os.environ["STUDIO_SCREENSHOT"], full_page=True)
                    page.locator('[data-page="fleet"]').click()
                    page.locator("#ledgerFile").set_input_files(str(ledger))
                    page.locator("#ledgerHead").fill(receipt["head"])
                    page.locator("#inspectLedger").click()
                    expect(page.locator("#lChecked")).to_have_text("MATCHED")
                    expect(page.locator("#ledgerRows")).to_contain_text("test-asset")
                    page.locator("#ledgerHead").fill("0"*64)
                    page.locator("#inspectLedger").click()
                    expect(page.locator("#ledgerError")).to_contain_text("checkpoint")
                    expect(page.locator("#ledgerResult")).to_be_hidden()
                    page.locator("#clearLedger").click()
                    expect(page.locator("#ledgerError")).to_have_text("")
                    page.locator('[data-page="integrity"]').click()
                    page.locator("#artifact").set_input_files(str(folder/"artifact.txt"))
                    sha="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
                    page.locator("#artifactExpected").fill(sha)
                    page.locator("#hashArtifact").click()
                    expect(page.locator("#aStatus")).to_have_text("MATCH")
                    expect(page.locator("#aDigest")).to_have_text(sha)
                    with page.expect_download() as info:
                        page.locator("#exportArtifact").click()
                    payload=json.loads(Path(info.value.path()).read_text())
                    assert payload["chain_anchored"] is False
                    (folder/"artifact2.txt").write_bytes(b"two")
                    files=[str(folder/"artifact.txt"),str(folder/"artifact2.txt")]
                    page.locator("#manifestArtifacts").set_input_files(files)
                    page.locator("#buildManifest").click()
                    expect(page.locator("#manifestStatus")).to_have_text("BUILT")
                    with page.expect_download() as info:
                        page.locator("#exportManifest").click()
                    manifest_path=folder/"release.json"
                    manifest_path.write_bytes(Path(info.value.path()).read_bytes())
                    page.locator("#expectedManifest").set_input_files(str(manifest_path))
                    page.locator("#verifyManifest").click()
                    expect(page.locator("#manifestStatus")).to_have_text("MATCH")
                    (folder/"artifact2.txt").write_bytes(b"changed")
                    page.locator("#manifestArtifacts").set_input_files(files)
                    page.locator("#verifyManifest").click()
                    expect(page.locator("#manifestStatus")).to_have_text("MISMATCH")
                    expect(page.locator("#manifestSummary")).to_contain_text("1 mismatch")
                    page.set_viewport_size({"width":390,"height":844})
                    for name in ("bench","lab","fleet","integrity"):
                        page.locator(f'[data-page="{name}"]').click()
                        page.wait_for_timeout(100)
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),f"overflow: {name}"
                    assert not errors,errors
                    browser.close()
            finally:
                server.shutdown()
                thread.join(timeout=2)
    print("Browser smoke: desktop + 390px mobile; all four workspaces passed")


if __name__=="__main__":
    main()
