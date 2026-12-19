/**
 * On-screen controls and joystick support, added inside a game's frame.
 *
 * Games are written for the arrow keys and Space. On a tablet or touch screen
 * there is no keyboard, and a child with a USB joystick or gamepad has no way
 * in either. This script runs INSIDE the sandboxed frame (the game's CSP
 * already allows inline script and style) and turns both into the same key
 * presses the game listens for, so every game works without being rebuilt:
 *
 *   - a D-pad (arrows) and an A button (Space), shown on touch screens and
 *     behind a "🎮 Controls" switch everywhere else;
 *   - any connected gamepad: left stick or D-pad → arrows, A/B/X/Y → Space,
 *     Start → Enter.
 *
 * It touches nothing outside the frame and makes no network calls.
 */
const SCRIPT = `(function(){
if (window.__kaiPad) return; window.__kaiPad = 1;
var KEYS = {
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  a: { key: " ", code: "Space", keyCode: 32 },
  start: { key: "Enter", code: "Enter", keyCode: 13 }
};
var held = {};
function send(type, name) {
  var k = KEYS[name]; if (!k) return;
  var ev = new KeyboardEvent(type, { key: k.key, code: k.code, bubbles: true, cancelable: true });
  try { Object.defineProperty(ev, "keyCode", { get: function(){ return k.keyCode; } }); Object.defineProperty(ev, "which", { get: function(){ return k.keyCode; } }); } catch (e) {}
  (document.activeElement || document.body || document).dispatchEvent(ev);
}
function press(name) { if (held[name]) return; held[name] = 1; send("keydown", name); }
function release(name) { if (!held[name]) return; held[name] = 0; send("keyup", name); }

var css = document.createElement("style");
css.textContent = ".kai-pad{position:fixed;inset:auto 0 0 0;display:none;justify-content:space-between;align-items:flex-end;padding:10px 12px;pointer-events:none;z-index:2147483646;user-select:none;-webkit-user-select:none;touch-action:none}" +
  ".kai-pad.on{display:flex}" +
  ".kai-dpad{display:grid;grid-template-columns:repeat(3,48px);grid-template-rows:repeat(3,48px);gap:2px}" +
  ".kai-pad button{pointer-events:auto;border:0;border-radius:14px;background:rgba(255,255,255,.55);color:#1e1b4b;font:800 22px system-ui,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.25);touch-action:none;-webkit-tap-highlight-color:transparent}" +
  ".kai-pad button.down{background:rgba(196,181,253,.9)}" +
  ".kai-a{width:72px;height:72px;border-radius:50%!important;font-size:24px!important}" +
  ".kai-toggle{position:fixed;top:6px;right:6px;z-index:2147483647;border:0;border-radius:999px;padding:4px 10px;background:rgba(255,255,255,.75);color:#4c1d95;font:700 12px system-ui,sans-serif;cursor:pointer}";
document.head.appendChild(css);

var pad = document.createElement("div");
pad.className = "kai-pad";
pad.innerHTML = '<div class="kai-dpad"><span></span><button data-k="up" aria-label="Up">▲</button><span></span>' +
  '<button data-k="left" aria-label="Left">◀</button><span></span><button data-k="right" aria-label="Right">▶</button>' +
  '<span></span><button data-k="down" aria-label="Down">▼</button><span></span></div>' +
  '<button class="kai-a" data-k="a" aria-label="Action (Space)">A</button>';
var toggle = document.createElement("button");
toggle.className = "kai-toggle";
toggle.type = "button";

function setOn(on) { pad.classList.toggle("on", on); toggle.textContent = on ? "🎮 Hide controls" : "🎮 Controls"; }
var touch = false;
try { touch = window.matchMedia("(hover: none), (pointer: coarse)").matches; } catch (e) {}
toggle.addEventListener("click", function(){ setOn(!pad.classList.contains("on")); });

pad.querySelectorAll("button[data-k]").forEach(function(b){
  var name = b.getAttribute("data-k");
  function down(e){ e.preventDefault(); b.classList.add("down"); try { b.setPointerCapture(e.pointerId); } catch (x) {} press(name); }
  function up(e){ e.preventDefault(); b.classList.remove("down"); release(name); }
  b.addEventListener("pointerdown", down);
  b.addEventListener("pointerup", up);
  b.addEventListener("pointercancel", up);
  b.addEventListener("lostpointercapture", up);
  b.addEventListener("contextmenu", function(e){ e.preventDefault(); });
});

function mount() {
  if (!document.body) return setTimeout(mount, 30);
  document.body.appendChild(pad);
  document.body.appendChild(toggle);
  setOn(touch);
}
mount();

/* Joysticks and gamepads */
var padHeld = {};
function padSet(name, on) { if (on && !padHeld[name]) { padHeld[name] = 1; press(name); } else if (!on && padHeld[name]) { padHeld[name] = 0; release(name); } }
function poll() {
  var list = navigator.getGamepads ? navigator.getGamepads() : [];
  var g = null;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].connected) { g = list[i]; break; }
  if (g) {
    var ax = g.axes[0] || 0, ay = g.axes[1] || 0, b = g.buttons, on = function(n){ return !!(b[n] && b[n].pressed); };
    padSet("left", ax < -0.5 || on(14));
    padSet("right", ax > 0.5 || on(15));
    padSet("up", ay < -0.5 || on(12));
    padSet("down", ay > 0.5 || on(13));
    padSet("a", on(0) || on(1) || on(2) || on(3));
    padSet("start", on(9));
    requestAnimationFrame(poll);
  } else {
    for (var n in padHeld) padSet(n, false);
    polling = false;
  }
}
var polling = false;
function startPoll() { if (!polling) { polling = true; requestAnimationFrame(poll); } }
window.addEventListener("gamepadconnected", startPoll);
try { var gl = navigator.getGamepads ? navigator.getGamepads() : []; for (var j = 0; j < gl.length; j++) if (gl[j]) { startPoll(); break; } } catch (e) {}
})();`;

/** The game's HTML with the controls script added just before </body>. */
export function withGameControls(html: string): string {
  const tag = `<script>${SCRIPT}</script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${tag}</body>`) : `${html}${tag}`;
}
