"""Chromium proof on the actual compiled Terminal with isolated, deterministic candles."""
import os
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import expect, sync_playwright

base = os.getenv("CHART_SMOKE_URL", "http://127.0.0.1:8791")
out = Path(os.getenv("CHART_SMOKE_OUT", "/tmp/5trade-chart-smoke"))
out.mkdir(parents=True, exist_ok=True)
ohlcs = {
    18:(100,103,99,101),23:(99,101,94,98),25:(99,102,98,101),26:(101,107,100,106),
    27:(106,111,105,110),28:(110,116,109,115),29:(114,115,109,112),
    30:(112,113,107,109),31:(109,110,106,107),32:(107,110,104,108),
    33:(108,111,106,110),34:(110,112,109,111)
}
steps = {"5m":300_000,"15m":900_000,"4h":14_400_000}
crt_mode = {"wrong_provider": False}
def route_request(route):
    req = route.request
    u = urlsplit(req.url)
    if u.netloc != urlsplit(base).netloc:
        return route.abort()
    if req.is_navigation_request() and u.path == "/terminal":
        return route.fulfill(path=str(Path(__file__).resolve().parents[1] / "frontend" / "index.html"), content_type="text/html")
    if not u.path.startswith("/api/"):
        return route.continue_()
    query = {k:v[0] for k,v in parse_qs(u.query).items()}
    scope = {"symbol":query.get("symbol"),"provider":query.get("provider"),"timeframe":query.get("tf")}
    data = {"success":True,**scope}
    if u.path == "/api/me":
        data["user"] = {"username":"fixture","role":"owner"}
    elif u.path == "/api/preferences":
        data["preferences"] = {"theme":"dark"}
    elif u.path == "/api/market/candles":
        step = steps.get(scope["timeframe"],300_000)
        data["candles"] = [dict(zip(["o","h","l","c"],ohlcs.get(i,(100,101,99,100) if i<35 else (110,112,109,110))),t=1797004800000+i*step,closed=True) for i in range(40)]
        if scope["timeframe"] == "4h":
            data["candles"] = [{"t": 1797004800000 + 5 * steps["15m"], "o": 100, "h": 116, "l": 94, "c": 108, "closed": True}]
            if crt_mode["wrong_provider"]:
                data["provider"] = "another-provider"
    elif u.path == "/api/market/structure":
        data["report"] = {"candles":40,"levels":[],"premiumDiscount":{"high":116,"equilibrium":105,"low":94,"ote":{"deep":100,"shallow":102}}}
    elif u.path == "/api/instruments/actifs":
        data["instruments"] = []
    return route.fulfill(json=data)

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE","/usr/bin/chromium"),args=["--no-sandbox"])
    for name,w,h in [("desktop",1440,940),("mobile",390,844)]:
        page=browser.new_page(viewport={"width":w,"height":h},service_workers="block")
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        page.add_init_script("""(() => {
          const ctx = CanvasRenderingContext2D.prototype;
          const nativeFill = ctx.fillRect;
          window.geometryFills = {};
          ctx.fillRect = function (...args) {
            if (this.canvas.dataset.testid === "chart-overlay-canvas" && args[2] > 0 && args[3] > 0) {
              const color = this.fillStyle;
              window.geometryFills[color] = (window.geometryFills[color] || 0) + 1;
            }
            return nativeFill.apply(this, args);
          };
        })()""")
        page.route("**/*",route_request)
        page.goto(base,wait_until="domcontentloaded")
        page.locator("#workspace-content").wait_for()
        page.evaluate("window.dispatchEvent(new CustomEvent('5trade-nav',{detail:'live'}))")
        layer=page.get_by_text("Calques des tracés automatiques",exact=True)
        layer.wait_for(timeout=12000)
        layer.click()
        group=page.get_by_role("group",name="Calques des tracés automatiques")
        canvas=page.get_by_test_id("chart-overlay-canvas")
        canvas.wait_for()
        page.wait_for_function("""() => {
          const c=document.querySelector('[data-testid=chart-overlay-canvas]');
          return c?.width>200 && document.querySelector('.workspace-chart-legend')?.innerText.includes('S/R');
        }""")
        group.get_by_role("button",name="Tout masquer").click()
        legend=page.get_by_label("Légende des tracés")
        ote=group.get_by_role("button",name="OTE",exact=True)
        golden=group.get_by_role("button",name="Golden Zone",exact=True)
        fibonacci=group.get_by_role("button",name="Fibonacci",exact=True)
        expect(legend.get_by_text("OTE 0",exact=True)).to_be_visible()
        # The legacy backend object is present and its context has actually drawn.
        page.wait_for_function("""() => Object.keys(window.geometryFills).some(k => k.startsWith('rgba(242, 84, 91,'))""")
        ote.click()
        expect(legend.get_by_text("OTE 1",exact=True)).to_be_visible()
        expect(legend.get_by_text("Golden Zone 0",exact=True)).to_be_visible()
        expect(fibonacci).to_have_attribute("aria-pressed","false")
        assert page.evaluate("Object.keys(window.geometryFills).some(k=>k.startsWith('rgba(214, 166, 79,'))")
        ote.click()
        expect(legend.get_by_text("OTE 0",exact=True)).to_be_visible()
        golden.click()
        expect(legend.get_by_text("Golden Zone 1",exact=True)).to_be_visible()
        expect(legend.get_by_text("OTE 0",exact=True)).to_be_visible()
        golden.click()
        assert page.evaluate("!Object.keys(window.geometryFills).some(k=>k.startsWith('rgba(245, 158, 11,'))")
        # Context shading changes the visible RGB of overlapping Fibonacci lines.
        # Isolate it during the existing pixel-color assertion only.
        legacy=page.get_by_title("Order Blocks (OB) & Imbalances Fair Value Gaps (FVG)",exact=True)
        if "active" in (legacy.get_attribute("class") or "").split():
            legacy.click()
        fibonacci.click()
        page.wait_for_function("""() => {
         const c=document.querySelector('[data-testid=chart-overlay-canvas]'), d=c?.getContext('2d').getImageData(0,0,c.width,c.height).data;
         let n=0; for(let i=0;d&&i<d.length;i+=4) if(d[i]===214&&d[i+1]===166&&d[i+2]===79&&d[i+3]>100)n++;
         return n>40;
        }""")
        def measure():
            return canvas.evaluate("""c=>{
             const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data, rows={};
             for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){const i=4*(y*c.width+x);
               if(d[i]>=210&&d[i]<=218&&d[i+1]>=162&&d[i+1]<=170&&d[i+2]>=75&&d[i+2]<=83&&d[i+3]>90)
                 (rows[y]??=[]).push(x);
             }
             return Object.entries(rows).filter(([,xs])=>xs.length>20).map(([y,xs])=>[+y,xs[0],xs.at(-1)]);
            }""")
        before=measure()
        assert len(before)>=3 and all(0<=a<b<w for _,a,b in before),before
        group.get_by_role("button",name="Golden Zone",exact=True).click()
        assert group.get_by_role("button",name="Fibonacci",exact=True).get_attribute("aria-pressed")=="true"
        group.get_by_role("button",name="OTE",exact=True).click()
        canvas.scroll_into_view_if_needed()
        canvas.locator("..").screenshot(path=str(out/f"{name}.png"),animations="disabled")
        group.get_by_role("button",name="Fibonacci",exact=True).click()
        assert group.get_by_role("button",name="OTE",exact=True).get_attribute("aria-pressed")=="true"
        page.reload(wait_until="domcontentloaded")
        page.locator("#workspace-content").wait_for()
        page.evaluate("window.dispatchEvent(new CustomEvent('5trade-nav',{detail:'live'}))")
        layer.click()
        assert group.get_by_role("button",name="Fibonacci",exact=True).get_attribute("aria-pressed")=="false"
        assert group.get_by_role("button",name="OTE",exact=True).get_attribute("aria-pressed")=="true"
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
        assert not errors,errors
        print(f"{name}: {len(before)} canvas rows with Fibonacci geometry; independent layers and persistence PASS")
        crt_mode["wrong_provider"] = False
        page.get_by_role("button", name="15m", exact=True).first.click()
        expect(page.locator(".workspace-chart-heading h2")).to_contain_text("M15")
        group.get_by_role("button", name="Tout masquer").click()
        crt = group.get_by_role("button", name="CRT", exact=True)
        crt.click()
        ref = page.get_by_label("Référence CRT")
        ref.select_option("4h")
        expect(page.get_by_text("Range clôturé, attente d’un balayage", exact=True)).to_be_visible()
        expect(legend.get_by_text("CRT 5", exact=True)).to_be_visible()
        page.wait_for_function("""() => {
          const c=document.querySelector('[data-testid=chart-overlay-canvas]'), d=c?.getContext('2d').getImageData(0,0,c.width,c.height).data;
          for (let i=0;d&&i<d.length;i+=4) if(Math.abs(d[i]-167)<3&&Math.abs(d[i+1]-139)<3&&Math.abs(d[i+2]-250)<3&&d[i+3]>80) return true;
          return false;
        }""")
        canvas.locator("..").screenshot(path=str(out/f"{name}-crt-h4-m15.png"),animations="disabled")
        crt.click()
        expect(legend.get_by_text("CRT 0", exact=True)).to_be_visible()
        crt_mode["wrong_provider"] = True
        crt.click()
        expect(page.get_by_text("Flux de référence non confirmé", exact=True)).to_be_visible()
        expect(legend.get_by_text("CRT 0", exact=True)).to_be_visible()
        print(f"{name}: CRT H4/M15 5 canvas levels; incompatible provider not drawn")
        page.close()
    browser.close()
