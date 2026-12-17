"""Chromium smoke: Terminal's actual canvas, real estimator, no remote service."""
import json
from pathlib import Path
import os
import subprocess
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
base = os.getenv("CHART_SMOKE_URL", "http://127.0.0.1:8793")
out = Path(os.getenv("CHART_SMOKE_OUT", "/tmp/chart-tpo-smoke"))
out.mkdir(parents=True, exist_ok=True)
start = 1797004800000
steps = {"5m":300000,"15m":900000}
def respond(route):
    u = urlsplit(route.request.url)
    if u.netloc != urlsplit(base).netloc:
        return route.abort()
    if route.request.is_navigation_request() and u.path == "/terminal":
        return route.fulfill(path=str(root/"frontend"/"index.html"), content_type="text/html")
    if not u.path.startswith("/api/"):
        return route.continue_()
    q = {k:v[0] for k,v in parse_qs(u.query).items()}
    scope = {"symbol":q.get("symbol"),"provider":q.get("provider"),"timeframe":q.get("tf")}
    data = {"success":True, **scope}
    if u.path == "/api/me":
        data["user"] = {"username":"fixture","role":"owner"}
    if u.path == "/api/preferences":
        data["preferences"] = {"theme":"dark"}
    if u.path == "/api/instruments/actifs":
        data["instruments"] = [{"symbol":"R_75", "provider":"deriv","actif":True,"tf":"5m"}]
    if u.path == "/api/market/structure":
        data["report"] = {"levels":[], "volumeProfile":{"disponible":False}}
    if u.path == "/api/market/candles":
        step = steps.get(q.get("tf"),300000)
        data["candles"] = [dict(t=start+i*step,o=106+(i%4),h=118,l=96,c=110-(i%3),v=0,closed=True) for i in range(40)]
        if q.get("tpo") == "1":
            packet = {"source":"rest", **scope, "candles":data["candles"]}
            data["tpo"] = json.loads(subprocess.check_output(["node","-e",
                "const p=require('./api/engine/chart-tpo').projectChartTpo; process.stdout.write(JSON.stringify(p(JSON.parse(process.argv[1]),1797300000000)))",
                json.dumps(packet)],cwd=root))
            # Simulate an out-of-scope nested packet while the candles remain valid.
            if q.get("tf") == "15m":
                data["tpo"]["provider"] = "another-provider"
    return route.fulfill(json=data)

cyan = """() => {
  const c=document.querySelector('[data-testid=chart-overlay-canvas]'), d=c?.getContext('2d').getImageData(0,0,c.width,c.height).data;
  let n=0; for(let i=0;d&&i<d.length;i+=4) if(Math.abs(d[i]-34)<5&&Math.abs(d[i+1]-211)<5&&Math.abs(d[i+2]-238)<5&&d[i+3]>90)n++;
  return n;
}"""
with sync_playwright() as p:
    chromium = p.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE","/usr/bin/chromium"),args=["--no-sandbox"])
    for name,width,height in [("desktop",1440,940),("mobile",390,844)]:
        page = chromium.new_page(viewport={"width":width,"height":height},service_workers="block")
        exceptions=[]
        page.on("pageerror",lambda error:exceptions.append(str(error)))
        page.route("**/*",respond)
        page.goto(base,wait_until="domcontentloaded")
        page.locator("#workspace-content").wait_for()
        page.evaluate("window.dispatchEvent(new CustomEvent('5trade-nav',{detail:'live'}))")
        tpo = page.get_by_role("button",name="Profil temporel TPO",exact=True)
        volume = page.get_by_title("Profil estimé des volumes disponibles sur ce flux, pas un carnet d’ordres institutionnel",exact=True)
        tpo.wait_for()
        expect(tpo).to_have_attribute("aria-pressed","false")
        tpo.click()
        status=page.get_by_test_id("chart-tpo-status")
        expect(status).to_contain_text("TPO · R_75")
        expect(status).to_contain_text("40 clôtures · sans volume")
        legend=page.get_by_label("Légende des tracés")
        expect(legend.get_by_text("TPO 3",exact=True)).to_be_visible()
        page.wait_for_function("(" + cyan + ")() > 30")
        volume.click()
        expect(legend.get_by_text("TPO 3",exact=True)).to_be_visible()
        canvas=page.get_by_test_id("chart-overlay-canvas")
        canvas.locator("..").screenshot(path=str(out/f"{name}-tpo.png"),animations="disabled")
        tpo.click()
        expect(legend.get_by_text("TPO 0",exact=True)).to_be_visible()
        assert page.evaluate(cyan)==0
        tpo.click()
        page.get_by_role("button",name="15m",exact=True).first.click()
        expect(status).to_contain_text("indisponible")
        expect(legend.get_by_text("TPO 0",exact=True)).to_be_visible()
        assert not exceptions, exceptions
        print(f"{name}: 3 TPO canvas levels without volume; independent toggle; mismatched provider rejected")
        page.close()
    chromium.close()
