/* ===== page-scroll-guard-v1 ===== */
/* 페이지가 스크롤(관성·바운스 포함) 중일 때는 JS가 레이아웃/스크롤 위치를 건드리지 않도록 상태를 공유한다. */
(() => {
  let last = 0,
    timer = 0;
  window.__linkPageScrolling = () => performance.now() - last < 220;
  window.addEventListener(
    "scroll",
    () => {
      last = performance.now();
      clearTimeout(timer);
      timer = setTimeout(() => window.dispatchEvent(new Event("linkscrollsettle")), 260);
    },
    { passive: true },
  );
  /* 진단용: 주소 끝에 ?dbg=1 을 붙이면 스크롤 중 문서 높이·화면 높이가 바뀐 순간만 화면 왼쪽 아래에 표시한다. */
  if (/[?&]dbg=1/.test(location.search)) {
    const box = document.createElement("pre");
    box.style.cssText =
      "position:fixed;left:6px;bottom:6px;z-index:2147483647;margin:0;padding:6px 8px;max-width:92vw;font:11px/1.35 monospace;background:rgba(0,0,0,.78);color:#9f9;border-radius:8px;pointer-events:none;white-space:pre-wrap";
    const lines = [];
    let prev = null,
      raf = 0;
    const snap = () => {
      raf = 0;
      const sc = document.scrollingElement || document.documentElement,
        vv = window.visualViewport;
      const cur = {
        top: Math.round(sc.scrollTop),
        sh: sc.scrollHeight,
        ih: innerHeight,
        vh: vv ? Math.round(vv.height) : 0,
        vt: vv ? Math.round(vv.offsetTop) : 0,
      };
      if (prev) {
        const d = [];
        if (cur.sh !== prev.sh) d.push("문서높이 " + prev.sh + "→" + cur.sh);
        if (cur.ih !== prev.ih) d.push("innerH " + prev.ih + "→" + cur.ih);
        if (cur.vh !== prev.vh && Math.abs(cur.vh - prev.vh) > 0) d.push("vvH " + prev.vh + "→" + cur.vh);
        if (Math.abs(cur.top - prev.top) > 120) d.push("점프 top " + prev.top + "→" + cur.top);
        if (d.length) {
          lines.push((performance.now() / 1000).toFixed(2) + "s top=" + cur.top + " " + d.join(", "));
          if (lines.length > 8) lines.shift();
          box.textContent = lines.join("\n");
        }
      }
      prev = cur;
    };
    window.addEventListener(
      "scroll",
      () => {
        if (!raf) raf = requestAnimationFrame(snap);
      },
      { passive: true },
    );
    window.visualViewport?.addEventListener("resize", () => {
      if (!raf) raf = requestAnimationFrame(snap);
    });
    document.addEventListener("DOMContentLoaded", () => {
      box.textContent = "진단 모드: 스크롤해서 바운스를 재현해보세요\n(변화가 있을 때만 기록)";
      document.body.append(box);
    });
  }
})();
/* ===== link-page-edge-scroll-and-brand-select-fix-v1 ===== */
(() => {
  const chat = document.getElementById("chat");
  if (!chat || document.getElementById("linkPageScrollEdgeLeft")) return;
  // 가장자리 페이지 스크롤은 좌우 여백이 부족한 기기에서만 켠다:
  //  - 휴대폰 세로·가로 (짧은 변 < 600px)
  //  - 태블릿 세로
  // 태블릿 가로 모드와 컴퓨터(마우스/트랙패드)에서는 만들어진 요소도 숨기고 동작하지 않는다.
  const coarsePointer = matchMedia("(pointer:coarse)"),
    portraitMq = matchMedia("(orientation:portrait)");
  const enabled = () =>
    coarsePointer.matches &&
    (navigator.maxTouchPoints || 0) > 0 &&
    (Math.min(screen.width, screen.height) < 600 || portraitMq.matches);
  const EDGE_WIDTH = 40;
  const scroller = () => document.scrollingElement || document.documentElement;

  // 공통 드래그 스크롤: 한 프레임에 한 번만 scrollTop을 쓰고, 손을 뗄 때만 관성을 적용한다.
  const attachDrag = (el, canStart) => {
    let activeId = null,
      lastY = 0,
      lastTime = 0,
      velocity = 0,
      raf = 0,
      lastFrame = 0,
      pending = 0,
      applyRaf = 0;
    const MAX_V = 3; // px/ms, 갑작스러운 튕김 방지
    const stopMomentum = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastFrame = 0;
    };
    const applyPending = () => {
      applyRaf = 0;
      if (pending) {
        scroller().scrollTop += pending;
        pending = 0;
      }
    };
    const momentum = (now) => {
      if (!lastFrame) lastFrame = now;
      const dt = Math.min(32, now - lastFrame);
      lastFrame = now;
      scroller().scrollTop += velocity * dt;
      velocity *= Math.exp(-dt / 280);
      if (Math.abs(velocity) > 0.02) raf = requestAnimationFrame(momentum);
      else {
        raf = 0;
        lastFrame = 0;
        velocity = 0;
      }
    };
    el.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "touch" || !enabled() || (canStart && !canStart(e))) return;
        stopMomentum();
        velocity = 0;
        pending = 0;
        activeId = e.pointerId;
        lastY = e.clientY;
        lastTime = performance.now();
        try {
          el.setPointerCapture(activeId);
        } catch {}
        e.preventDefault();
      },
      { passive: false },
    );
    el.addEventListener(
      "pointermove",
      (e) => {
        if (activeId !== e.pointerId) return;
        e.preventDefault();
        const now = performance.now(),
          dy = lastY - e.clientY,
          dt = Math.max(8, now - lastTime);
        if (dy) {
          pending += dy;
          if (!applyRaf) applyRaf = requestAnimationFrame(applyPending);
          velocity = Math.max(-MAX_V, Math.min(MAX_V, velocity * 0.6 + (dy / dt) * 0.4));
        }
        lastY = e.clientY;
        lastTime = now;
      },
      { passive: false },
    );
    const finish = (e, allowMomentum) => {
      if (activeId !== e.pointerId) return;
      activeId = null;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}
      if (applyRaf) {
        cancelAnimationFrame(applyRaf);
        applyPending();
      }
      // 손가락이 멈춘 뒤 떼면 관성을 주지 않는다.
      const idle = performance.now() - lastTime;
      if (allowMomentum && idle < 80 && Math.abs(velocity) > 0.08) {
        lastFrame = 0;
        raf = requestAnimationFrame(momentum);
      } else velocity = 0;
    };
    el.addEventListener("pointerup", (e) => finish(e, true));
    el.addEventListener("pointercancel", (e) => finish(e, false));
    el.addEventListener("lostpointercapture", (e) => finish(e, false));
  };

  // 가장자리 요소는 문서 좌표(absolute)에 두어, 페이지 스크롤 중에는 위치 계산을 하지 않는다.
  const makeEdge = (id) => {
    const el = document.createElement("div");
    el.id = id;
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = `position:absolute;top:0;left:0;width:${EDGE_WIDTH}px;height:0;display:none;z-index:2147482000;background:transparent;touch-action:none;pointer-events:auto;-webkit-user-select:none;user-select:none;contain:strict`;
    document.documentElement.append(el);
    attachDrag(el);
    return el;
  };
  const left = makeEdge("linkPageScrollEdgeLeft"),
    right = makeEdge("linkPageScrollEdgeRight");

  // 채팅 메시지가 짧아 내부 스크롤이 불가능할 때는 빈 여백도 같은 방식으로 페이지를 드래그 스크롤한다.
  attachDrag(chat, (e) => {
    if (e.target.closest?.(".msg-row,button,a,input,textarea,select,[role=button],.message-actions")) return false;
    if (chat.scrollHeight > chat.clientHeight + 2) return false;
    return true;
  });

  const setCss = (el, prop, val) => {
    if (el.style[prop] !== val) el.style[prop] = val;
  };
  // 문서 기준 좌표를 offsetTop 체인으로 계산한다. 스크롤 위치(고무줄 바운스 중 포함)와 무관하므로 값이 흔들리지 않는다.
  const docPos = (el) => {
    let x = 0,
      y = 0,
      n = el;
    while (n) {
      x += n.offsetLeft || 0;
      y += n.offsetTop || 0;
      n = n.offsetParent;
    }
    return { x, y };
  };
  const place = () => {
    if (!enabled()) {
      setCss(left, "display", "none");
      setCss(right, "display", "none");
      return;
    }
    const w = chat.offsetWidth,
      hh = chat.offsetHeight;
    if (!w || !hh) {
      setCss(left, "display", "none");
      setCss(right, "display", "none");
      return;
    }
    const pos = docPos(chat),
      t = pos.y + "px",
      h = hh + "px";
    [left, right].forEach((el) => {
      setCss(el, "display", "block");
      setCss(el, "top", t);
      setCss(el, "height", h);
    });
    setCss(left, "left", Math.max(0, pos.x - EDGE_WIDTH / 2) + "px");
    setCss(right, "left", Math.min(innerWidth - EDGE_WIDTH, pos.x + w - EDGE_WIDTH / 2) + "px");
  };
  let placeQueued = false;
  const placeSoon = () => {
    if (placeQueued) return;
    placeQueued = true;
    requestAnimationFrame(() => {
      placeQueued = false;
      if (window.__linkPageScrolling?.()) {
        setTimeout(placeSoon, 260);
        return;
      }
      place();
    });
  };
  // 스크롤이 끝난 뒤에만 한 번 재확인 (스크롤 도중에는 아무 작업도 하지 않음)
  window.addEventListener("resize", placeSoon, { passive: true });
  window.addEventListener("orientationchange", placeSoon, { passive: true });
  window.visualViewport?.addEventListener("resize", placeSoon, { passive: true });
  coarsePointer.addEventListener?.("change", placeSoon);
  portraitMq.addEventListener?.("change", placeSoon);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(placeSoon);
    ro.observe(chat);
    ro.observe(document.body);
  }
  place();
  const brand = document.querySelector("#brandline .brandname");
  if (brand) {
    brand.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") e.preventDefault();
    });
    brand.addEventListener("selectstart", (e) => e.preventDefault());
    brand.addEventListener("contextmenu", (e) => e.preventDefault());
  }
})();
/* ===== chat-touch-takeover-v1 ===== */
/* iOS는 페이지가 관성으로 움직이는 중 시작한 터치를 계속 페이지 스크롤에 묶어 둔다.
   그 순간에 채팅창을 만지면 채팅창이 대신 스크롤되도록 직접 처리한다. */
(() => {
  const chat = document.getElementById("chat");
  if (!chat) return;
  const coarse = matchMedia("(pointer:coarse)");
  let manual = false,
    lastY = 0,
    lastT = 0,
    v = 0,
    raf = 0,
    lastFrame = 0,
    lastPageScrollAt = 0;
  // 페이지 관성이 실제로 진행 중인 경우에만 채팅 스크롤을 넘겨받는다.
  // 기존 220ms 판정은 페이지 스크롤이 이미 멈춘 뒤의 터치까지 가로채 채팅 스크롤 시작을 늦출 수 있다.
  window.addEventListener(
    "scroll",
    () => {
      lastPageScrollAt = performance.now();
    },
    { passive: true },
  );
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastFrame = 0;
  };
  const momentum = (now) => {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(32, now - lastFrame);
    lastFrame = now;
    const before = chat.scrollTop;
    chat.scrollTop += v * dt;
    v *= Math.exp(-dt / 320);
    if (Math.abs(v) > 0.02 && chat.scrollTop !== before) raf = requestAnimationFrame(momentum);
    else {
      raf = 0;
      lastFrame = 0;
    }
  };
  chat.addEventListener(
    "touchstart",
    (e) => {
      stop();
      manual = false;
      if (e.touches.length !== 1 || !coarse.matches) return;
      if (!window.__linkPageScrolling?.() || performance.now() - lastPageScrollAt > 70) return;
      if (chat.scrollHeight <= chat.clientHeight + 1) return;
      manual = true;
      lastY = e.touches[0].clientY;
      lastT = performance.now();
      v = 0;
    },
    { passive: true },
  );
  chat.addEventListener(
    "touchmove",
    (e) => {
      if (!manual) return;
      if (!e.cancelable) {
        manual = false;
        return;
      }
      e.preventDefault();
      const y = e.touches[0].clientY,
        now = performance.now(),
        dy = lastY - y;
      if (dy) {
        chat.scrollTop += dy;
        v = Math.max(-3, Math.min(3, v * 0.6 + (dy / Math.max(8, now - lastT)) * 0.4));
      }
      lastY = y;
      lastT = now;
    },
    { passive: false },
  );
  const end = () => {
    if (!manual) return;
    manual = false;
    if (performance.now() - lastT < 80 && Math.abs(v) > 0.08) {
      lastFrame = 0;
      raf = requestAnimationFrame(momentum);
    }
  };
  chat.addEventListener("touchend", end, { passive: true });
  chat.addEventListener(
    "touchcancel",
    () => {
      manual = false;
    },
    { passive: true },
  );
})();
/* ===== admin-select-scroll-jump-guard-v1 ===== */
/* 방 선택란(select)을 연 채 아래로 스크롤하다 목록이 닫힐 때, iOS가 포커스가 남은 선택란을 화면에 보이게 하려고
   페이지를 위로 끌어올리는 현상을 막는다. (1) 스크롤이 시작되면 선택란 포커스를 먼저 풀고,
   (2) 그래도 손을 대지 않았는데 한 번에 크게 위로 튀면 원래 위치로 되돌린다. */
(() => {
  const sel = document.getElementById("adminRoomSelect");
  if (!sel) return;
  const sc = () => document.scrollingElement || document.documentElement;
  let touching = false,
    prevTop = sc().scrollTop,
    guardUntil = 0;
  const on = (t, f) => document.addEventListener(t, f, { passive: true, capture: true });
  on("touchstart", () => {
    touching = true;
  });
  on("touchend", () => {
    touching = false;
  });
  on("touchcancel", () => {
    touching = false;
  });
  sel.addEventListener("blur", () => {
    guardUntil = performance.now() + 1500;
  });
  sel.addEventListener("change", () => {
    guardUntil = performance.now() + 1500;
  });
  window.addEventListener(
    "scroll",
    () => {
      const cur = sc().scrollTop,
        now = performance.now(),
        watching = document.activeElement === sel || now < guardUntil;
      if (watching && !touching && prevTop - cur > 150) {
        sc().scrollTo({ top: prevTop, left: 0, behavior: "instant" });
        try {
          sel.blur();
        } catch {}
        return; // prevTop 유지
      }
      if (document.activeElement === sel && Math.abs(cur - prevTop) > 2) {
        try {
          sel.blur();
        } catch {}
      }
      prevTop = cur;
    },
    { passive: true },
  );
})();
/* ===== status-style ===== */
(() => {
  const R = [
    ["ok", /(차단했습니다|차단을 해제했습니다)\.?$/],
    ["busy", /…$|\.\.\.$|연결 중|확인 중|불러오는 중|전송 중|업로드 중/],
    ["error", /실패|불가|오류|거부|차단|사용할 수 없|틀렸|일치하지|올바르지|만료|초과|않/],
    ["ok", /완료|성공|입장했|전환했|변경했|복구했|삭제했|저장했|정리했|로그인했/],
    ["warn", /입력|선택하|확인하세요|필요|없습니다/],
  ];
  const cls = (t) => (R.find(([, r]) => r.test(t)) || ["info"])[0];
  const watch = (el) => {
    if (!el) return;
    const f = () => {
      const t = el.textContent.trim(),
        st = t ? cls(t) : "info";
      el.dataset.state = st;
      if (st === "error" || st === "warn") {
        el.classList.remove("flash");
        void el.offsetWidth;
        el.classList.add("flash");
      }
      if (st === "error" && el.id === "status") el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    new MutationObserver(f).observe(el, { childList: true, characterData: true, subtree: true });
    f();
  };
  watch(document.getElementById("status"));
  watch(document.getElementById("adminStatus"));
})();
