import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  push,
  query,
  limitToLast,
  onChildAdded,
  get,
  runTransaction,
  serverTimestamp,
  set,
  update,
  remove,
  onValue,
  orderByKey,
  endAt,
  limitToFirst,
  onChildChanged,
  onDisconnect,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
const firebaseConfig = {
  apiKey: "AIzaSyAbcrOyj7_cZvgi2C1YAlChQ2EYMhzb7Qw",
  authDomain: "link-12855.firebaseapp.com",
  databaseURL: "https://link-12855-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "link-12855",
  storageBucket: "link-12855.firebasestorage.app",
  messagingSenderId: "160690043744",
  appId: "1:160690043744:web:6ce06f7c946251b3b0fc05",
};
const app = initializeApp(firebaseConfig),
  auth = getAuth(app),
  db = getDatabase(app),
  $ = (id) => document.getElementById(id);
let room = "",
  roomTitle = "",
  stopMessages = null,
  stopBlocked = null,
  joined = false,
  isAdmin = false,
  adminRoom = "",
  adminOldestKey = null;
let selectedAdminMessages = new Set(),
  adminMessageSelectionMode = false,
  adminLongPressTimer = null,
  adminLongPressTriggered = false;
let selectedTrashMessages = new Set(),
  trashSelectionMode = false,
  trashLongPressTimer = null,
  trashLongPressTriggered = false,
  trashCategory = "user";
const renderedMessages = new Map();
const editingMessageKeys = new Set();
let replyTarget = null,
  activeMessageActions = null;
// LINK 로고: 단일 클릭은 새로고침, 더블 클릭은 예비 관리자 모드 진입
let logoRefreshTimer = null,
  adminTapCount = 0,
  adminTapTimer = null,
  adminEntryDelay = null,
  provisionalExitTimer = null;
let adminSecurityEnhanced = false,
  adminSecuritySettingLoaded = false,
  adminLoginLogoTaps = 0,
  adminLoginLogoTimer = null,
  adminLoginChallengeReady = false;
const adminLoginPanel = $("adminLoginPanel");
const ADMIN_EMAIL = "dominic91109110@gmail.com";
const resetProvisionalMode = () => {
  clearTimeout(provisionalExitTimer);
  provisionalExitTimer = null;
  clearTimeout(adminTapTimer);
  adminTapTimer = null;
  adminTapCount = 0;
};
$("brandline")?.addEventListener("click", (e) => {
  if (!e.target.closest(".logo-mark,.brandname")) return;

  // 로그인 창이 열린 뒤에는 보안 강화가 켜져 있을 때만 로고 3회 확인에 사용한다.
  if (!adminLoginPanel.classList.contains("hidden")) {
    if (!adminSecurityEnhanced) return;
    if (adminLoginChallengeReady) return;
    if (!$("adminPassword").value) {
      adminLoginLogoTaps = 0;
      clearTimeout(adminLoginLogoTimer);
      adminLoginLogoTimer = null;
      return;
    }
    if (adminLoginLogoTaps === 0) {
      adminLoginLogoTimer = setTimeout(() => {
        adminLoginLogoTaps = 0;
        adminLoginLogoTimer = null;
        adminLoginChallengeReady = false;
      }, 3000);
    }
    adminLoginLogoTaps++;
    if (adminLoginLogoTaps >= 3) {
      clearTimeout(adminLoginLogoTimer);
      adminLoginLogoTimer = null;
      adminLoginLogoTaps = 3;
      adminLoginChallengeReady = true;
    }
    return;
  }

  if (logoRefreshTimer !== null) {
    clearTimeout(logoRefreshTimer);
    logoRefreshTimer = null;
    adminTapCount = 1;
    clearTimeout(provisionalExitTimer);
    provisionalExitTimer = setTimeout(() => {
      resetProvisionalMode();
    }, 1000);
    return;
  }
  if (provisionalExitTimer !== null) {
    if (adminEntryDelay !== null) {
      clearTimeout(adminEntryDelay);
      adminEntryDelay = null;
      resetProvisionalMode();
      return;
    }
    adminTapCount++;
    clearTimeout(provisionalExitTimer);
    provisionalExitTimer = setTimeout(() => resetProvisionalMode(), 1000);
    if (adminTapCount === 4) {
      clearTimeout(adminEntryDelay);
      adminEntryDelay = setTimeout(async () => {
        adminEntryDelay = null;
        await loadAdminSecuritySetting();
        adminLoginPanel.classList.remove("hidden");
        adminLoginLogoTaps = 0;
        adminLoginChallengeReady = false;
        clearTimeout(adminLoginLogoTimer);
        adminLoginLogoTimer = null;
        if (!adminSecurityEnhanced) $("adminStatus").textContent = "관리자 계정으로 로그인하세요.";
        $("adminPassword").focus();
      }, 1000);
    }
    return;
  }
  logoRefreshTimer = setTimeout(() => {
    logoRefreshTimer = null;
    location.reload();
  }, 300);
});
const isReservedNick = (n) =>
  String(n || "")
    .replace(/[\s\u200b-\u200d\ufeff]/g, "")
    .includes("관리자");
const nicknameBlocked = () => {
  if (!isAdmin && isReservedNick($("nickname").value)) {
    status("닉네임에 ‘관리자’가 들어간 이름은 사용할 수 없습니다.");
    return true;
  }
  return false;
};
const normalizeRoomName = (s) =>
  String(s || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .slice(0, 48);
let roomCredentialsDirty = false;
const updateJoinButton = () => {
  $("joinRoom").disabled = !roomCredentialsDirty || !$("roomName").value.trim() || !$("roomPassword").value;
};
["roomName", "roomPassword"].forEach((id) =>
  $(id).addEventListener("input", () => {
    roomCredentialsDirty = true;
    updateJoinButton();
  }),
);
$("roomName").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    $("roomPassword").focus();
  }
});
async function roomKeyFromName(name) {
  return "r" + (await digest(normalizeRoomName(name))).slice(0, 40);
}
// ----- 방 이름 별칭 -----
// 방 ID(rooms/키)는 처음 만들 때의 이름으로 정해집니다. 이름을 바꾸면 roomAliases/새 이름의 키 = 방 ID 를 남겨
// 새 이름으로도 같은 방을 찾습니다.
async function readAlias(key) {
  try {
    return (await get(ref(db, "roomAliases/" + key))).val() || null;
  } catch (_) {
    return null; // 별칭 규칙을 아직 게시하지 않은 경우
  }
}
// 입력한 이름의 방을 찾음. renamed: 이 이름은 바뀌기 전 이름
async function findRoom(name) {
  const key = await roomKeyFromName(name);
  const snap = await get(ref(db, "rooms/" + key + "/info"));
  if (snap.exists()) {
    const current = await roomKeyFromName(String(snap.val().name || name));
    if (current !== key && (await readAlias(current)) === key) return { code: key, info: null, renamed: true };
    return { code: key, info: snap.val() };
  }
  const target = await readAlias(key);
  if (target) {
    const aliased = await get(ref(db, "rooms/" + target + "/info"));
    if (aliased.exists() && (await roomKeyFromName(String(aliased.val().name))) === key)
      return { code: target, info: aliased.val() };
  }
  return { code: key, info: null };
}
function status(t) {
  $("status").textContent = t;
}
// ----- 앱 안에서 뜨는 확인창 (브라우저 기본 confirm 대체) -----
function linkConfirm(message, okText) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const isBlock = okText === "차단";
    const title = isBlock
      ? "참여자 차단"
      : /방 정보/.test(message)
        ? "방 삭제"
        : /영구 삭제/.test(message)
          ? "영구 삭제"
          : /30일/.test(message)
            ? "오래된 메시지 정리"
            : /선택한/.test(message)
              ? "선택한 메시지 삭제"
              : "메시지 삭제";
    const ov = document.createElement("div");
    ov.id = "linkConfirmOverlay";
    ov.setAttribute("role", "alertdialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", title);
    const card = document.createElement("div");
    card.className = "lc-card";
    const icon = document.createElement("div");
    icon.className = "lc-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = isBlock
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
    const h = document.createElement("h3");
    h.className = "lc-title";
    h.textContent = title;
    const msg = document.createElement("p");
    msg.className = "lc-msg";
    msg.textContent = message;
    const btns = document.createElement("div");
    btns.className = "lc-btns";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "lc-cancel";
    cancel.textContent = "취소";
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "lc-ok";
    ok.textContent = okText || "확인";
    btns.append(cancel, ok);
    card.append(icon, h, msg, btns);
    ov.append(card);
    let closed = false;
    const done = (v) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKey, true);
      ov.remove();
      try {
        prevFocus && prevFocus.focus && prevFocus.focus({ preventScroll: true });
      } catch {}
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      } else if (e.key === "Tab") {
        e.preventDefault();
        (document.activeElement === ok ? cancel : ok).focus({ preventScroll: true });
      }
    };
    cancel.onclick = () => done(false);
    ok.onclick = () => done(true);
    ov.addEventListener("click", (e) => {
      if (e.target === ov) done(false);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);
    try {
      cancel.focus({ preventScroll: true });
    } catch {}
  });
}
let blockedScreen = null;
function showBlockedScreen(roomName) {
  if (!blockedScreen) {
    blockedScreen = document.createElement("div");
    blockedScreen.id = "blockedScreen";
    blockedScreen.setAttribute("role", "alertdialog");
    blockedScreen.setAttribute("aria-modal", "true");
    const card = document.createElement("div");
    card.className = "blocked-card";
    const heading = document.createElement("h1");
    heading.textContent = "관리자에 의해 차단되었습니다";
    const message = document.createElement("p");
    message.id = "blockedRoomMessage";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "사이트 닫기";
    close.onclick = () => {
      window.close();
      if (!window.closed) {
        document.body.innerHTML =
          '<main style="font-family:system-ui;padding:28px;text-align:center"><h2>사이트를 닫아 주세요</h2><p>브라우저 정책상 이 탭을 자동으로 닫을 수 없습니다.</p></main>';
      }
    };
    card.append(heading, message, close);
    blockedScreen.append(card);
    document.body.append(blockedScreen);
  }
  const message = blockedScreen.querySelector("#blockedRoomMessage");
  message.textContent = roomName
    ? "‘" + roomName + "’ 채팅방 이용이 차단되었습니다. 이 방에 다시 접속할 수 없습니다."
    : "이 채팅방 이용이 차단되었습니다. 이 방에 다시 접속할 수 없습니다.";
  blockedScreen.classList.add("visible");
}
async function authReady() {
  if (!auth.currentUser) await signInAnonymously(auth);
}
function userStateKey() {
  const uid = auth.currentUser?.uid;
  return uid ? "link-user-state:" + uid : null;
}
function getUserState() {
  try {
    const key = userStateKey();
    return key ? JSON.parse(localStorage.getItem(key) || "null") : null;
  } catch {
    return null;
  }
}
function saveUserState() {
  const key = userStateKey();
  if (!key) return;
  const prior = getUserState() || {};
  const state = {
    ...prior,
    nickname: $("nickname").value,
    message: $("message").value,
    roomCode: room || prior.roomCode || "",
    roomTitle: roomTitle || prior.roomTitle || "",
    scrollTop: $("chat").scrollTop,
  };
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {}
}
let stateSaveTimer = null;
const scheduleUserStateSave = () => {
  clearTimeout(stateSaveTimer);
  stateSaveTimer = setTimeout(saveUserState, 120);
};
["nickname", "message"].forEach((id) => $(id).addEventListener("input", scheduleUserStateSave));
$("chat").addEventListener("scroll", scheduleUserStateSave, { passive: true });
window.addEventListener("beforeunload", saveUserState);
async function digest(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function linkifyText(container, value) {
  const appendSelectableText = (text) => {
    if (!text) return;
    const span = document.createElement("span");
    span.className = "selectable-message-text";
    span.textContent = text;
    container.append(span);
  };
  const re = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
  let last = 0,
    m;
  while ((m = re.exec(value))) {
    if (m.index > last) appendSelectableText(value.slice(last, m.index));
    let raw = m[0],
      url = raw.replace(/[),.!?;:]+$/g, "");
    let tail = raw.slice(url.length);
    if (url) {
      const a = document.createElement("a");
      a.href = /^https?:\/\//i.test(url) ? url : "https://" + url;
      a.textContent = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      container.append(a);
    }
    if (tail) appendSelectableText(tail);
    last = m.index + raw.length;
  }
  if (last < value.length) appendSelectableText(value.slice(last));
}
function keepReplyMessageVisible(row, alignBottom = false, smooth = false) {
  if (!row || !row.isConnected) return;
  const chat = $("chat"),
    messageRect = row.getBoundingClientRect(),
    chatRect = chat.getBoundingClientRect();
  const visibleTop = chatRect.top + chat.clientTop,
    visibleBottom = visibleTop + chat.clientHeight;
  let delta = 0;
  if (alignBottom) {
    // 메뉴가 추가된 뒤 하단에 가려지거나 하단 여백이 14px 미만일 때만 필요한 만큼 올림
    const targetBottom = visibleBottom - 14;
    if (messageRect.bottom > targetBottom) delta = messageRect.bottom - targetBottom;
    if (messageRect.height > chat.clientHeight) delta = messageRect.top - visibleTop;
  } else if (messageRect.height > chat.clientHeight) delta = messageRect.top - visibleTop;
  else if (messageRect.bottom > visibleBottom) delta = messageRect.bottom - visibleBottom;
  else if (messageRect.top < visibleTop) delta = messageRect.top - visibleTop;
  if (Math.abs(delta) > 1) {
    if (smooth) chat.scrollTo({ top: chat.scrollTop + delta, behavior: "smooth" });
    else chat.scrollTop += delta;
  }
}
// ===== 터치 키보드 대응 =====
let fitTimers = [],
  guardTouchAt = 0,
  guardBtn = null;
const keyboardVisible = () => {
  const vv = window.visualViewport;
  return !!vv && window.innerHeight - vv.height > 100;
};
const typingNow = () => document.activeElement === $("message") && keyboardVisible();
function scrollPageToBottom() {
  const sc = document.scrollingElement || document.documentElement;
  sc.scrollTo({ top: sc.scrollHeight, left: 0, behavior: "instant" });
}
// 입력 폼 아래쪽이 키보드(보이는 화면) 아래로 내려가 있으면 그만큼만 즉시 올린다.
// 키보드 높이만큼 페이지 아래에 여백(--kb)을 줘서, 맨 아래 입력창도 키보드 위로 올릴 수 있게 한다.
function syncKeyboardPad() {
  if (window.__linkPageScrolling?.()) return;
  const vv = window.visualViewport,
    ae = document.activeElement,
    editing = !!ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName);
  const kb = vv && editing && vv.scale < 1.02 ? Math.round(window.innerHeight - vv.height) : 0;
  const val = (kb > 100 ? kb : 0) + "px",
    root = document.documentElement;
  if (root.style.getPropertyValue("--kb") !== val) root.style.setProperty("--kb", val);
}
// 입력 폼 아래쪽이 키보드(보이는 화면) 아래로 내려가 있으면 그만큼만 즉시 올린다.
function revealComposer() {
  if (window.__linkPageScrolling?.()) return;
  syncKeyboardPad();
  // 페이지 끝을 넘어 고무줄처럼 늘어나는 중(오버스크롤)에는 위치를 보정하지 않는다. 보정하면 입력창이 튕겨 보인다.
  {
    const sc = document.scrollingElement || document.documentElement;
    if (sc.scrollTop < 0 || sc.scrollTop + window.innerHeight > sc.scrollHeight + 1) return;
  }
  const vv = window.visualViewport,
    bottom = vv ? vv.offsetTop + vv.height : window.innerHeight,
    delta = $("form").getBoundingClientRect().bottom + 12 - bottom;
  if (delta > 1) window.scrollBy({ top: delta, left: 0, behavior: "instant" });
}
window.addEventListener("linkscrollsettle", () => {
  syncKeyboardPad();
});
// 입력 모드에 들어가면 키보드가 올라오는 동안 프레임마다 확인해, 키보드가 뜬 즉시 맨 아래로 내리고 입력창을 키보드 위에 맞춘다.
let fitRaf = 0;
function fitComposerSoon(toBottom) {
  const until = performance.now() + 1800;
  let bottomDone = !toBottom;
  if (fitRaf) cancelAnimationFrame(fitRaf);
  const tick = () => {
    fitRaf = 0;
    if (keyboardVisible()) {
      if (!bottomDone) {
        syncKeyboardPad();
        scrollPageToBottom();
        bottomDone = true;
      }
      revealComposer();
    }
    if (performance.now() < until) fitRaf = requestAnimationFrame(tick);
  };
  tick();
}
function setReplyTarget(d, key, row) {
  replyTarget = {
    key,
    uid: String(d.uid || ""),
    nickname: String(d.nickname || "익명"),
    text: String(d.text || d.attachmentName || "[첨부 파일]").slice(0, 180),
  };
  const preview = $("replyPreview");
  preview.classList.remove("hidden");
  preview.querySelector(".reply-preview-text").textContent =
    "답장 · " + replyTarget.nickname + " : " + replyTarget.text;
  // 답장을 누르면 바로 입력 모드(키보드)로 전환하고, 입력 폼이 키보드에 가리지 않게 화면을 맨 아래로 내린다.
  const input = $("message");
  try {
    input.focus({ preventScroll: true });
  } catch {
    input.focus();
  }
  fitComposerSoon(true);
}
function clearReplyTarget() {
  replyTarget = null;
  $("replyPreview").classList.add("hidden");
  $("replyPreview").querySelector(".reply-preview-text").textContent = "";
}
$("cancelReply").onclick = clearReplyTarget;
const CHAT_AUTO_SCROLL_THRESHOLD = 40; // 최하단에서 40px 이내면 새 메시지 수신 시 자동 스크롤
let chatTouching = false;
const chatInteractionBox = $("chat");
chatInteractionBox.addEventListener(
  "touchstart",
  () => {
    chatTouching = true;
  },
  { passive: true },
);
chatInteractionBox.addEventListener(
  "touchend",
  () => {
    chatTouching = false;
  },
  { passive: true },
);
chatInteractionBox.addEventListener(
  "touchcancel",
  () => {
    chatTouching = false;
  },
  { passive: true },
);
chatInteractionBox.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch") chatTouching = true;
});
window.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "touch") chatTouching = false;
});
window.addEventListener("pointercancel", (e) => {
  if (e.pointerType !== "touch") chatTouching = false;
});

// iOS Safari 터치 롱프레스는 개별 메시지 이벤트가 아닌 채팅창의 단일 캡처 경로에서 처리한다.
// 메시지가 새로 렌더링되거나 교체되어도 이벤트 감지기가 중복 등록되지 않는다.
let activeMessageTouch = null;
function clearActiveMessageTouch() {
  if (!activeMessageTouch) return;
  clearTimeout(activeMessageTouch.timer);
  activeMessageTouch.row?.classList.remove("hold-active", "outside-hold-active");
  activeMessageTouch = null;
}
document.addEventListener(
  "touchstart",
  (e) => {
    if (e.touches.length !== 1) {
      clearActiveMessageTouch();
      return;
    }
    const t = e.changedTouches[0];
    // 채팅 바깥(웹 전체 스크롤)에서 시작한 터치는 바로 건너뛴다.
    // elementFromPoint는 터치마다 강제 레이아웃/히트테스트를 일으켜 스크롤 시작 순간 프레임이 끊기는 원인이 된다.
    if (!(e.target instanceof Element) || !e.target.closest("#chat")) {
      clearActiveMessageTouch();
      return;
    }
    const target = e.target;
    const row = target.closest(".msg-row");
    const gesture = row?.__linkTouchGesture;
    if (!gesture) {
      clearActiveMessageTouch();
      return;
    }
    clearActiveMessageTouch();
    // 메시지 행의 말풍선 바깥쪽 빈 공간에서는 브라우저가 같은 줄 말풍선의
    // 텍스트를 대신 선택하지 못하도록 해당 터치가 끝날 때까지 선택을 막는다.
    if (!gesture.box.contains(target)) {
      const outside = { row, gesture, id: t.identifier, x: t.clientX, y: t.clientY, timer: null, outside: true };
      activeMessageTouch = outside;
      row.classList.add("outside-hold-active");
      return;
    }
    if (
      gesture.isInteractive({ target, clientX: t.clientX, clientY: t.clientY }) ||
      gesture.isTextPoint({ target, clientX: t.clientX, clientY: t.clientY })
    )
      return;
    gesture.setGestureDone(false);
    const active = { row, gesture, id: t.identifier, x: t.clientX, y: t.clientY, timer: null };
    activeMessageTouch = active;
    row.classList.add("hold-active");
    active.timer = setTimeout(() => {
      if (activeMessageTouch !== active) return;
      activeMessageTouch = null;
      row.classList.remove("hold-active");
      gesture.setGestureDone(true);
      gesture.showActions();
    }, 560);
  },
  { capture: true, passive: true },
);
document.addEventListener(
  "touchmove",
  (e) => {
    const active = activeMessageTouch;
    if (!active) return;
    if (e.touches.length > 1) {
      clearActiveMessageTouch();
      return;
    }
    const t = Array.from(e.touches).find((x) => x.identifier === active.id);
    if (t && Math.hypot(t.clientX - active.x, t.clientY - active.y) > 10) clearActiveMessageTouch();
  },
  { capture: true, passive: true },
);
const finishMessageTouch = (e) => {
  const active = activeMessageTouch;
  if (!active) return;
  if (Array.from(e.changedTouches || []).some((x) => x.identifier === active.id)) clearActiveMessageTouch();
};
document.addEventListener("touchend", finishMessageTouch, { capture: true, passive: true });
document.addEventListener("touchcancel", finishMessageTouch, { capture: true, passive: true });
// ===== 날짜 구분선 · 이전 메시지 앞에 붙이기 · 읽음 표시 공용 상태 =====
let prependCtx = null; // 이전 기록을 맨 위에 끼워 넣는 동안에만 {anchor,lastDay}
let lastChatScrollAt = 0;
const readState = { list: [] };
function dayKeyOf(date) {
  return (
    date.getFullYear() +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(date.getDate()).padStart(2, "0")
  );
}
function makeDayDivider(day) {
  const el = document.createElement("div");
  el.className = "day-divider";
  el.dataset.day = day;
  el.setAttribute("role", "separator");
  const [y, m, dd] = day.split("-").map(Number);
  el.textContent = new Date(y, m - 1, dd).toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  return el;
}
function lastMessageRow(chatBox) {
  let n = chatBox.lastElementChild;
  while (n && !n.classList.contains("msg-row")) n = n.previousElementSibling;
  return n;
}
function firstMessageKey() {
  return $("chat").querySelector(".msg-row[data-message-key]")?.dataset.messageKey || "";
}
function isOlderThanLoaded(key) {
  const first = firstMessageKey();
  return !!(first && key && key < first);
}
// 새 메시지 행을 제자리에 배치하고, 날짜가 바뀌는 곳에만 구분선을 넣는다.
function placeNewRow(chatBox, row) {
  const day = row.dataset.day || "";
  if (prependCtx) {
    if (day && day !== prependCtx.lastDay) chatBox.insertBefore(makeDayDivider(day), prependCtx.anchor);
    chatBox.insertBefore(row, prependCtx.anchor);
    if (day) prependCtx.lastDay = day;
    return;
  }
  const key = row.dataset.messageKey || "",
    lastRow = lastMessageRow(chatBox);
  if (key && lastRow && lastRow.dataset.messageKey && key < lastRow.dataset.messageKey) {
    // 기기 시계 차이로 순서가 살짝 뒤바뀐 메시지는 맞는 자리에 끼워 넣는다.
    let n = lastRow;
    while (n && !(n.classList.contains("msg-row") && n.dataset.messageKey && n.dataset.messageKey < key))
      n = n.previousElementSibling;
    if (n) {
      n.after(row);
      return;
    }
    chatBox.insertBefore(row, chatBox.firstChild);
    return;
  }
  if (day && day !== (lastRow?.dataset.day || "")) chatBox.append(makeDayDivider(day));
  chatBox.append(row);
}
// 채팅창 안의 내용이 나중에 커질 때(이미지 로딩 등) 보고 있던 위치를 유지한다.
// 맨 아래를 보고 있었다면 맨 아래에 붙여 두고, 보이는 영역 위쪽에서 커지면 그만큼 보정한다.
function insertKeepingChatPosition(container, insert) {
  const chat = $("chat");
  if (!chat.contains(container) || !chat.clientHeight || chat.style.display === "none") {
    insert();
    return;
  }
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < CHAT_AUTO_SCROLL_THRESHOLD;
  const above = container.getBoundingClientRect().top < chat.getBoundingClientRect().top;
  const h0 = chat.scrollHeight,
    top0 = chat.scrollTop;
  insert();
  const dh = chat.scrollHeight - h0;
  if (Math.abs(dh) < 1) return;
  if (atBottom && !chatTouching) chat.scrollTop = chat.scrollHeight;
  else if (above) chat.scrollTop = top0 + dh;
}
function readersFor(key) {
  const me = auth.currentUser?.uid;
  return readState.list.filter((r) => r.uid !== me && typeof r.key === "string" && r.key >= key);
}
function applyReadLabel(el) {
  const readers = readersFor(el.dataset.key || ""),
    n = readers.length;
  let text = "";
  if (n)
    text =
      el.dataset.names === "1"
        ? " · 읽음: " + readers.map((r) => String(r.nickname || "익명").slice(0, 24)).join(", ")
        : " · 읽음 " + n;
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !n;
  el.title = n ? "눌러서 읽은 사람 보기" : "";
}
function refreshReadReceipts() {
  const chat = $("chat"),
    atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < CHAT_AUTO_SCROLL_THRESHOLD;
  chat.querySelectorAll(".msg-read").forEach(applyReadLabel);
  if (atBottom && !chatTouching && chat.style.display !== "none") chat.scrollTop = chat.scrollHeight;
}
function render(d, key, replace = false) {
  if (!d || typeof d !== "object" || d.kind === "room-meta") return;
  const chatBox = $("chat");
  const previous = key
    ? renderedMessages.get(key) || Array.from(chatBox.children).find((el) => el.dataset?.messageKey === String(key))
    : null;
  const oldScrollTop = chatBox.scrollTop,
    wasAtBottom = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < CHAT_AUTO_SCROLL_THRESHOLD,
    shouldAutoScroll = wasAtBottom && !chatTouching;

  if (key && renderedMessages.has(key) && !replace) return;
  const own = !!(d.uid && auth.currentUser && d.uid === auth.currentUser.uid);
  const row = document.createElement("div");
  row.className = "msg-row" + (own ? " mine" : "");
  if (key) row.dataset.messageKey = String(key);
  const box = document.createElement("div");
  box.className = "msg" + (own ? " mine" : "");
  const meta = document.createElement("div");
  meta.className = "meta";
  const sentDate = d.timestamp ? new Date(d.timestamp) : null;
  if (sentDate && !Number.isNaN(sentDate.getTime())) row.dataset.day = dayKeyOf(sentDate);
  const time =
    sentDate && !Number.isNaN(sentDate.getTime())
      ? sentDate.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })
      : "";
  const nick = document.createElement("span");
  nick.textContent = String(d.nickname || "익명").slice(0, 24);
  if (d.admin === true) nick.className = "nick-admin";
  meta.append(nick);
  if (time) {
    meta.append(document.createTextNode(" · "));
    const timeLabel = document.createElement("span");
    timeLabel.className = "msg-time";
    timeLabel.textContent = time;
    timeLabel.title = "한 번 누르면 날짜 보기 · 길게 누르면 메시지 메뉴";
    timeLabel.setAttribute("role", "button");
    timeLabel.setAttribute("tabindex", "0");
    let showDate = false;
    const toggleMessageDate = () => {
      if (gestureDone) {
        gestureDone = false;
        return;
      }
      showDate = !showDate;
      timeLabel.textContent = showDate
        ? `${sentDate.getFullYear()}.${String(sentDate.getMonth() + 1).padStart(2, "0")}.${String(sentDate.getDate()).padStart(2, "0")}`
        : time;
    };
    timeLabel.addEventListener("click", toggleMessageDate);
    timeLabel.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleMessageDate();
      }
    });
    meta.append(timeLabel);
  }
  if (d.editedAt) meta.append(document.createTextNode(" · 수정됨"));
  if (own && key && !d.deleted) {
    const readLabel = document.createElement("span");
    readLabel.className = "msg-read";
    readLabel.dataset.key = String(key);
    applyReadLabel(readLabel);
    readLabel.addEventListener("click", () => {
      if (gestureDone) {
        gestureDone = false;
        return;
      }
      readLabel.dataset.names = readLabel.dataset.names === "1" ? "0" : "1";
      applyReadLabel(readLabel);
    });
    meta.append(readLabel);
  }
  if (d.deleted) {
    const notice = document.createElement("div");
    notice.className = "text deleted-message";
    notice.textContent = d.deletedByRole === "admin" ? "관리자에 의해 삭제된 메시지입니다" : "삭제된 메시지입니다";
    box.append(meta, notice);
    row.append(box);
    if (previous?.parentNode) previous.replaceWith(row);
    else placeNewRow(chatBox, row);
    if (key) {
      for (const duplicate of Array.from(chatBox.children)) {
        if (duplicate !== row && duplicate.dataset?.messageKey === String(key)) duplicate.remove();
      }
      renderedMessages.set(key, row);
    }
    if (!prependCtx) {
      if (shouldAutoScroll) chatBox.scrollTop = chatBox.scrollHeight;
      else if (chatTouching) chatBox.scrollTop = oldScrollTop;
    }
    return;
  }
  const txt = document.createElement("div");
  txt.className = "text";
  if (d.replyTo && typeof d.replyTo === "object") {
    const quote = document.createElement("div");
    quote.className = "reply-quote";
    const originalText = String(d.replyTo.text || "");
    const quoteText = document.createElement("span");
    quoteText.className = "selectable-message-text";
    quoteText.textContent =
      "↳ " +
      String(d.replyTo.nickname || "익명") +
      " : " +
      originalText.slice(0, 10) +
      (originalText.length > 10 ? "…" : "");
    quote.append(quoteText);
    box.append(meta, quote);
  } else box.append(meta);
  linkifyText(txt, String(d.text || "").slice(0, 5000));
  box.append(txt);
  renderMessageAttachments(box, d);
  let holdTimer = null,
    gestureDone = false,
    holdStart = null;
  const startInlineMessageEdit = (actions) => {
    actions.remove();
    if (activeMessageActions === actions) activeMessageActions = null;
    const original = String(d.text || "");
    editingMessageKeys.add(key);
    const controls = document.createElement("div");
    controls.className = "message-inline-edit-controls";
    const save = document.createElement("button");
    save.type = "button";
    save.className = "secondary";
    save.textContent = "저장";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "secondary";
    cancel.textContent = "취소";
    let saving = false,
      finished = false;
    const finishEdit = (value = original) => {
      if (finished) return;
      finished = true;
      txt.contentEditable = "false";
      txt.removeAttribute("role");
      txt.removeAttribute("aria-label");
      txt.removeAttribute("aria-multiline");
      txt.removeEventListener("keydown", onEditKeydown);
      txt.removeEventListener("paste", onEditPaste);
      txt.classList.remove("message-editing-text");
      txt.replaceChildren();
      linkifyText(txt, String(value).slice(0, 5000));
      controls.remove();
      editingMessageKeys.delete(key);
    };
    const cancelEdit = () => {
      if (!saving) finishEdit(original);
    };
    cancel.onclick = cancelEdit;
    const saveEdit = async () => {
      if (saving || finished) return;
      const next = String(txt.innerText || txt.textContent || "")
        .replace(/\r/g, "")
        .trim();
      if (!next) {
        status("빈 메시지로 수정할 수 없습니다.");
        txt.focus();
        return;
      }
      if (next === original) {
        finishEdit(original);
        return;
      }
      saving = true;
      save.disabled = true;
      cancel.disabled = true;
      try {
        const mref = ref(db, "rooms/" + room + "/messages/" + key);
        const historyKey = push(ref(db, "rooms/" + room + "/messages/" + key + "/editHistory")).key;
        const now = Date.now();
        const changes = { text: next.slice(0, 5000), editedAt: now, editedBy: auth.currentUser.uid };
        changes["editHistory/" + historyKey] = { text: original, editedAt: now, editedBy: auth.currentUser.uid };
        await update(mref, changes);
        d.text = next.slice(0, 5000);
        d.editedAt = now;
        finishEdit(next);
      } catch (e) {
        saving = false;
        save.disabled = false;
        cancel.disabled = false;
        status("메시지 수정 실패: " + e.message);
        txt.focus();
      }
    };
    save.onclick = saveEdit;
    const onEditKeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelEdit();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        saveEdit();
      }
    };
    const onEditPaste = (e) => {
      e.preventDefault();
      const plain = (e.clipboardData || window.clipboardData).getData("text/plain");
      document.execCommand("insertText", false, plain.slice(0, 5000));
    };
    txt.textContent = original;
    txt.contentEditable = "true";
    txt.setAttribute("role", "textbox");
    txt.setAttribute("aria-label", "메시지 수정 내용");
    txt.setAttribute("aria-multiline", "true");
    txt.classList.add("message-editing-text");
    txt.addEventListener("keydown", onEditKeydown);
    txt.addEventListener("paste", onEditPaste);
    controls.append(save, cancel);
    box.append(controls);
    txt.focus();
    const range = document.createRange();
    range.selectNodeContents(txt);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };
  const showActions = () => {
    const existing = box.querySelector(".message-actions");
    if (existing && activeMessageActions === existing) {
      const restoreTop = existing._scrollBefore;
      existing.remove();
      activeMessageActions = null;
      if (Number.isFinite(restoreTop)) $("chat").scrollTop = restoreTop;
      return;
    }
    if (activeMessageActions?.isConnected) {
      const restoreTop = activeMessageActions._scrollBefore;
      activeMessageActions.remove();
      if (Number.isFinite(restoreTop)) $("chat").scrollTop = restoreTop;
    }
    activeMessageActions = null;
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions._scrollBefore = $("chat").scrollTop;
    activeMessageActions = actions;
    actions.addEventListener("pointerdown", (e) => e.stopPropagation());
    const reply = document.createElement("button");
    reply.type = "button";
    reply.className = "secondary";
    reply.textContent = "답장";
    let replyInputMode = "hardware";
    reply.addEventListener("pointerdown", (e) => {
      replyInputMode = e.pointerType === "touch" || e.pointerType === "pen" ? "touch" : "hardware";
    });
    reply.onclick = () => {
      actions.remove();
      if (activeMessageActions === actions) activeMessageActions = null;
      setReplyTarget(d, key, row, replyInputMode);
    };
    actions.append(reply);
    if (isAdmin) {
      if (!d.deleted) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "secondary";
        edit.textContent = "수정";
        edit.onclick = () => startInlineMessageEdit(actions);
        actions.append(edit);
      }
      const del = document.createElement("button");
      del.type = "button";
      del.className = "danger";
      del.textContent = "삭제";
      del.onclick = async () => {
        actions.remove();
        if (activeMessageActions === actions) activeMessageActions = null;
        if (!(await linkConfirm("이 메시지를 관리자 권한으로 삭제할까요?", "삭제"))) return;
        try {
          const deletedAt = Date.now();
          await update(ref(db, "rooms/" + room + "/messages/" + key), {
            deleted: true,
            deletedAt,
            deletedBy: auth.currentUser.uid,
            deletedByRole: "admin",
            deletedText: String(d.text || ""),
          });
          render(
            { ...d, deleted: true, deletedAt, deletedByRole: "admin", deletedText: String(d.text || "") },
            key,
            true,
          );
        } catch (e) {
          status("메시지 삭제 실패: " + e.message);
        }
      };
      actions.append(del);
      if (d.uid && d.uid !== auth.currentUser?.uid) {
        const block = document.createElement("button");
        block.type = "button";
        block.className = "danger";
        block.textContent = "차단";
        block.onclick = async () => {
          actions.remove();
          if (activeMessageActions === actions) activeMessageActions = null;
          if (!(await linkConfirm(String(d.nickname || "이 참여자") + "를 이 채팅방에서 차단할까요?", "차단"))) return;
          try {
            await set(ref(db, "rooms/" + room + "/blocked/" + d.uid), true);
            status(String(d.nickname || "참여자") + "를 차단했습니다.");
          } catch (e) {
            status("참여자 차단 실패: " + e.message);
          }
        };
        actions.append(block);
      }
    } else if (own) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary";
      edit.textContent = "수정";
      edit.onclick = () => startInlineMessageEdit(actions);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "secondary";
      del.textContent = "삭제";
      del.onclick = async () => {
        actions.remove();
        if (activeMessageActions === actions) activeMessageActions = null;
        if (!(await linkConfirm("이 메시지를 삭제할까요?", "삭제"))) return;
        try {
          const deletedAt = Date.now();
          await update(ref(db, "rooms/" + room + "/messages/" + key), {
            deleted: true,
            deletedAt,
            deletedBy: auth.currentUser.uid,
            deletedByRole: "user",
            deletedText: String(d.text || ""),
          });
          render(
            { ...d, deleted: true, deletedAt, deletedByRole: "user", deletedText: String(d.text || "") },
            key,
            true,
          );
        } catch (e) {
          status("메시지 삭제 실패: " + e.message);
        }
      };
      actions.append(edit, del);
    }
    box.append(actions);
    // 버튼이 추가되어 메시지 높이가 늘어나면 메시지 전체의 아래 끝을 채팅창 하단에 맞춤
    keepReplyMessageVisible(row, true, false);
  };
  const isInteractive = (e) =>
    !!e.target.closest?.("button,a,input,textarea,select,.message-actions,.attachment-content");
  // 실제 글자 획이 있는 위치만 텍스트로 취급한다.
  // 전체 문장 Range는 줄 전체의 빈 영역까지 포함할 수 있으므로 문자 단위로 검사한다.
  const isTextPoint = (e) => {
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return false;
    const areas = box.querySelectorAll(".text,.reply-quote");
    for (const area of areas) {
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const value = node.nodeValue || "";
        if (!value.trim()) continue;
        const range = document.createRange();
        let offset = 0;
        for (const char of value) {
          const next = offset + char.length;
          if (!/\s/u.test(char)) {
            try {
              range.setStart(node, offset);
              range.setEnd(node, next);
              const rects = range.getClientRects();
              for (const rect of rects) {
                if (
                  e.clientX >= rect.left - 1 &&
                  e.clientX <= rect.right + 1 &&
                  e.clientY >= rect.top - 1 &&
                  e.clientY <= rect.bottom + 1
                )
                  return true;
              }
            } catch {}
          }
          offset = next;
        }
      }
    }
    return false;
  };
  row.__linkTouchGesture = {
    box,
    isInteractive,
    isTextPoint,
    showActions,
    setGestureDone(value) {
      gestureDone = value;
    },
  };
  const clearHold = () => {
    clearTimeout(holdTimer);
    holdTimer = null;
    holdStart = null;
    row.classList.remove("hold-active");
  };
  const startHold = (e) => {
    // 터치 입력은 iPad Safari에서 Pointer Events가 취소되는 경우가 있어
    // 아래의 Touch Events 경로로만 처리한다.
    if (e.pointerType === "touch") return;
    if (!box.contains(e.target) || isInteractive(e) || isTextPoint(e)) return;
    gestureDone = false;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    clearTimeout(holdTimer);
    holdStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    row.classList.add("hold-active");
    holdTimer = setTimeout(() => {
      if (!holdStart || holdStart.pointerId !== e.pointerId) return;
      gestureDone = true;
      showActions();
    }, 560);
  };
  row.addEventListener("pointerdown", startHold);
  row.addEventListener(
    "pointermove",
    (e) => {
      if (!holdStart || holdStart.pointerId !== e.pointerId) return;
      if (Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 12) clearHold();
    },
    { passive: true },
  );
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => row.addEventListener(ev, clearHold));
  // 터치 롱프레스는 위의 document 캡처 감지기에서 처리한다.
  // 각 메시지에는 마우스/트랙패드용 contextmenu 처리만 남긴다.
  row.addEventListener("contextmenu", (e) => {
    if (isInteractive(e) || isTextPoint(e)) return;
    e.preventDefault();
    if (!gestureDone) {
      gestureDone = true;
      clearHold();
      showActions();
    }
  });
  row.append(box);
  if (previous?.parentNode) previous.replaceWith(row);
  else placeNewRow(chatBox, row);
  if (key) {
    for (const duplicate of Array.from(chatBox.children)) {
      if (duplicate !== row && duplicate.dataset?.messageKey === String(key)) duplicate.remove();
    }
    renderedMessages.set(key, row);
  }
  if (!prependCtx) {
    if (shouldAutoScroll) chatBox.scrollTop = chatBox.scrollHeight;
    else if (chatTouching) chatBox.scrollTop = oldScrollTop;
  }
}
function formatSize(n) {
  return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
}
function toBase64(buffer) {
  let bytes = new Uint8Array(buffer),
    bin = "",
    chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
// 저장 위치 선택: 데스크톱 Chrome/Edge는 저장 창, iPad·iPhone은 공유 시트의 "파일에 저장", 그 외는 일반 다운로드
async function saveBlobWithPicker(blob, name) {
  const fallback = () => {
    const u = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = u;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  };
  try {
    if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({ suggestedName: name });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      status("파일을 저장했습니다.");
      return;
    }
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  } catch (e) {
    if (e && e.name === "AbortError") return;
  }
  fallback();
}
function base64ToBlob(data, type) {
  const raw = atob(data),
    arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return new Blob([arr], { type });
}
// 사진은 채팅창에 가벼운 미리보기(preview)를 먼저 보여주고, 저장할 때만 원본(data)을 받는다.
// 미리보기가 없는 예전 사진은 false를 돌려 기존 방식(원본 표시)으로 처리한다.
async function showImagePreview(id, name, type, container) {
  let preview = null;
  try {
    preview = (await get(ref(db, "attachments/" + id + "/preview"))).val();
  } catch {
    return false;
  }
  if (typeof preview !== "string" || !preview) return false;
  const img = document.createElement("img");
  img.className = "preview";
  img.alt = name;
  img.style.maxHeight = "320px";
  img.style.objectFit = "contain";
  img.src = URL.createObjectURL(base64ToBlob(preview, "image/jpeg"));
  try {
    await img.decode();
  } catch {}
  const a = document.createElement("a");
  a.className = "download";
  a.href = "#";
  a.textContent = "이미지 저장";
  a.setAttribute("aria-label", "이미지 저장: " + name);
  let original = null,
    loading = false;
  a.onclick = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!original) {
      loading = true;
      const label = a.textContent;
      a.textContent = "원본 불러오는 중…";
      try {
        const v = (await get(ref(db, "attachments/" + id + "/data"))).val();
        if (typeof v !== "string") throw new Error("파일 데이터가 없습니다.");
        original = base64ToBlob(v, /^image\/(png|jpeg|gif|webp)$/.test(type) ? type : "application/octet-stream");
      } catch (err) {
        status("파일 열기 실패: " + err.message);
        return;
      } finally {
        a.textContent = label;
        loading = false;
      }
    }
    saveBlobWithPicker(original, name);
  };
  insertKeepingChatPosition(container, () => container.replaceChildren(img, a));
  return true;
}
async function openAttachment(id, name, type, size, container) {
  try {
    if (String(type || "").startsWith("image/") && (await showImagePreview(id, name, type, container))) return;
    const snap = await get(ref(db, "attachments/" + id + "/data"));
    if (!snap.exists()) throw new Error("파일 데이터가 없습니다.");
    const data = snap.val();
    if (typeof data !== "string") throw new Error("파일 형식이 올바르지 않습니다.");
    const safeType =
      /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp3|ogg|wav)|application\/pdf|text\/plain)$/.test(
        type,
      )
        ? type
        : "application/octet-stream";
    const blob = base64ToBlob(data, safeType),
      url = URL.createObjectURL(blob);
    if (safeType.startsWith("image/") || safeType.startsWith("video/") || safeType.startsWith("audio/")) {
      const isImage = safeType.startsWith("image/"),
        isAudio = safeType.startsWith("audio/");
      let el = isImage ? document.createElement("img") : document.createElement(isAudio ? "audio" : "video");
      el.className = "preview";
      el.src = url;
      if (isImage) {
        el.style.maxHeight = "320px";
        el.style.objectFit = "contain";
      }
      if (el.tagName === "VIDEO" || el.tagName === "AUDIO") {
        el.controls = true;
        el.preload = "metadata";
      }
      el.alt = name;
      const a = document.createElement("a");
      a.className = "download";
      a.href = url;
      a.download = name;
      a.onclick = (e) => {
        e.preventDefault();
        saveBlobWithPicker(blob, name);
      };
      a.textContent = isImage ? "이미지 저장" : isAudio ? "음성 저장" : "동영상 저장";
      a.setAttribute("aria-label", a.textContent + ": " + name);
      if (isImage) {
        try {
          await el.decode();
        } catch {}
        insertKeepingChatPosition(container, () => container.replaceChildren(el, a));
      } else container.replaceChildren(el, a);
    } else {
      container.replaceChildren();
      if (safeType === "application/pdf") {
        const pdf = document.createElement("iframe");
        pdf.className = "preview";
        pdf.title = name;
        pdf.src = url;
        pdf.style.width = "100%";
        pdf.style.height = "min(70vh,560px)";
        pdf.style.border = "1px solid var(--line)";
        pdf.style.borderRadius = "10px";
        container.append(pdf);
      }
      const a = document.createElement("a");
      a.className = "download";
      a.href = url;
      a.download = name;
      a.onclick = (e) => {
        e.preventDefault();
        saveBlobWithPicker(blob, name);
      };
      a.textContent = safeType === "application/pdf" ? "PDF 저장" : "파일 저장";
      container.append(a);
    }
  } catch (e) {
    status("파일 열기 실패: " + e.message);
  }
}
function allowedFile(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return (
    [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "webp",
      "heic",
      "heif",
      "avif",
      "mp4",
      "webm",
      "mov",
      "m4v",
      "3gp",
      "ogg",
      "mp3",
      "wav",
      "pdf",
      "txt",
      "csv",
      "json",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "ppt",
      "pptx",
      "zip",
      "html",
      "hwp",
      "hwpx",
    ].includes(ext) &&
    !["exe", "msi", "bat", "cmd", "com", "scr", "js", "mjs", "jar", "apk", "dmg", "sh", "ps1"].includes(ext)
  );
}
function getMessageAttachments(d) {
  if (Array.isArray(d?.attachments)) return d.attachments.filter((a) => a && a.attachmentId && a.attachmentName);
  return d?.attachmentId && d?.attachmentName
    ? [
        {
          attachmentId: d.attachmentId,
          attachmentName: d.attachmentName,
          attachmentType: d.attachmentType,
          attachmentSize: d.attachmentSize,
        },
      ]
    : [];
}
function renderMessageAttachments(parent, d) {
  const files = getMessageAttachments(d);
  files.forEach((a) => {
    const name = String(a.attachmentName || "첨부 파일"),
      type = a.attachmentType || "application/octet-stream",
      size = Number(a.attachmentSize) || 0;
    if (type.startsWith("image/")) {
      const media = document.createElement("div");
      media.className = "attachment-content";
      parent.append(media);
      openAttachment(a.attachmentId, name, type, size, media);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "filebtn message-file-toggle";
      btn.textContent = "파일: " + name.slice(0, 120) + " · " + formatSize(size);
      const media = document.createElement("div");
      media.className = "attachment-content";
      media.hidden = true;
      btn.onclick = async () => {
        const chat = $("chat");
        if (media.hidden) {
          media.hidden = false;
          btn.setAttribute("aria-expanded", "true");
          await openAttachment(a.attachmentId, name, type, size, media);
          /* 다운로드 버튼이 채팅 영역 아래쪽에 가려질 때에만 필요한 만큼 스크롤 (채팅창 아래 여백은 유지)
             버튼이 화면에 그려지기 전에 바로 이동해, 버튼이 뜬 뒤 화면이 한 번 더 튀지 않게 한다. */
          if (!btn.isConnected || media.hidden) return;
          const download = media.querySelector(".download");
          if (!download) return;
          const chatRect = chat.getBoundingClientRect();
          const downloadRect = download.getBoundingClientRect();
          const visibleBottom = chatRect.bottom - (parseFloat(getComputedStyle(chat).paddingBottom) || 0);
          /* 버튼이 말풍선의 마지막 요소면 말풍선 끝까지를 기준으로 해서, 말풍선 아래 테두리·여백이 잘리지 않게 한다. */
          const bubble = media.closest(".msg");
          const targetRect = bubble && media === bubble.lastElementChild ? bubble.getBoundingClientRect() : downloadRect;
          const overflow = targetRect.bottom - visibleBottom;
          if (overflow > 1) chat.scrollTop += overflow;
        } else {
          /* 접을 때 저장해 둔 이전 scrollTop으로 되돌리지 않아 화면이 갑자기 이동하지 않게 한다. */
          const currentTop = chat.scrollTop;
          media.hidden = true;
          media.replaceChildren();
          btn.setAttribute("aria-expanded", "false");
          chat.scrollTop = currentTop;
        }
      };
      btn.setAttribute("aria-expanded", "false");
      parent.append(btn, media);
    }
  });
}

async function attachRoom(code, title) {
  stopTyping();
  if (stopMessages) stopMessages();
  if (stopBlocked) stopBlocked();
  resetRoomExtras();
  room = code;
  roomTitle = title || code;
  try {
    localStorage.setItem("link-last-room", JSON.stringify({ code: room, title: roomTitle }));
    const key = userStateKey(),
      prior = getUserState() || {};
    if (key) localStorage.setItem(key, JSON.stringify({ ...prior, roomCode: room, roomTitle: roomTitle }));
  } catch {}
  joined = false;
  renderedMessages.clear();
  $("chat").replaceChildren();
  $("message").disabled = true;
  $("send").disabled = true;
  $("fileInput").disabled = true;
  $("galleryInput").disabled = true;
  $("currentRoomName").textContent = roomTitle;
  $("currentRoom").dataset.joined = "1";
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Firebase 로그인 UID를 확인할 수 없습니다.");
  // 멤버 등록이 완료되기 전에 메시지 리스너를 시작하면 보안 규칙이 읽기를 거부할 수 있어 순서를 보장합니다.
  await set(ref(db, "rooms/" + room + "/members/" + uid), true);
  joined = true;
  const messagesRef = ref(db, "rooms/" + room + "/messages");
  status("채팅 기록을 불러오는 중…");
  // 입장할 때는 최근 100개만 받고, 그보다 오래된 기록은 채팅창을 맨 위까지 올렸을 때 100개씩 더 받는다.
  const messageQuery = query(messagesRef, orderByKey(), limitToLast(100));
  // 대화 기록이 한꺼번에 들어올 때(입장 직후) 메시지마다 레이아웃을 강제 계산하면 화면이 끊긴다.
  // 들어오는 메시지를 큐에 모아 프레임마다 조금씩 처리하고, 많을 때는 채팅창을 숨긴 채 만든 뒤 한 번에 보여준다.
  const msgQueue = [],
    loadWaiters = [];
  let drainRaf = 0,
    bulkHidden = false,
    placeholder = null,
    quietTimer = 0,
    initialDone = false,
    disposed = false;
  const markInitialDone = () => {
    if (initialDone) return;
    initialDone = true;
    loadWaiters.splice(0).forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  };
  const armQuiet = (ms) => {
    clearTimeout(quietTimer);
    quietTimer = setTimeout(markInitialDone, ms);
  };
  const afterInitialLoad = (cb) => {
    if (initialDone) cb();
    else loadWaiters.push(cb);
  };
  armQuiet(1200);
  const processItem = (it) => {
    try {
      const s = it.s;
      if (it.changed) {
        if (editingMessageKeys.has(s.key)) return;
        if (!renderedMessages.has(s.key) && isOlderThanLoaded(s.key)) return;
        render(s.val(), s.key, true);
        return;
      }
      // 100개 범위 밖으로 밀려났다가 다시 들어오는 오래된 메시지는 위로 스크롤할 때 순서대로 불러오므로 여기서는 건너뛴다.
      if (isOlderThanLoaded(s.key)) return;
      const chat = $("chat"),
        wasAlreadyRendered = renderedMessages.has(s.key),
        distance = chat.scrollHeight - chat.scrollTop - chat.clientHeight,
        wasAtBottom = distance < CHAT_AUTO_SCROLL_THRESHOLD;
      render(s.val(), s.key);
      if (!bulkHidden && !wasAlreadyRendered && !wasAtBottom && !chatTouching) status("새 메시지가 도착했습니다.");
      if (initialDone && !wasAlreadyRendered) handleIncomingMessage(s.val());
    } catch (e) {
      status((it.changed ? "메시지 갱신 오류: " : "메시지 표시 오류: ") + (e?.message || String(e)));
    }
  };
  const beginBulk = () => {
    const chat = $("chat");
    bulkHidden = true;
    placeholder = document.createElement("div");
    placeholder.className = "panel chat-loading-ph";
    placeholder.style.height = chat.offsetHeight + "px";
    placeholder.textContent = "채팅 기록을 불러오는 중…";
    chat.before(placeholder);
    chat.style.display = "none";
  };
  const endBulk = () => {
    if (!bulkHidden) return;
    bulkHidden = false;
    const chat = $("chat");
    chat.style.display = "";
    placeholder?.remove();
    placeholder = null;
    chat.scrollTop = chat.scrollHeight;
    chat.classList.add("chat-reveal");
    setTimeout(() => chat.classList.remove("chat-reveal"), 450);
  };
  const drain = () => {
    drainRaf = 0;
    if (disposed) return;
    if (!bulkHidden && msgQueue.length > 12) beginBulk();
    const budget = bulkHidden ? 10 : 6,
      start = performance.now();
    while (msgQueue.length && performance.now() - start < budget) processItem(msgQueue.shift());
    if (msgQueue.length) {
      drainRaf = requestAnimationFrame(drain);
      return;
    }
    endBulk();
    armQuiet(250);
    scheduleMarkRead();
  };
  const enqueue = (s, changed) => {
    if (disposed) return;
    clearTimeout(quietTimer);
    msgQueue.push({ s, changed });
    if (!drainRaf) drainRaf = requestAnimationFrame(drain);
  };
  const stopAdded = onChildAdded(
    messageQuery,
    (s) => enqueue(s, false),
    (e) => status("메시지 수신 실패: " + e.message + " · Firebase Realtime Database 읽기 규칙을 확인하세요."),
  );
  const stopChanged = onChildChanged(
    messageQuery,
    (s) => enqueue(s, true),
    (e) => status("메시지 갱신 실패: " + e.message),
  );
  stopMessages = () => {
    disposed = true;
    stopAdded();
    stopChanged();
    msgQueue.length = 0;
    if (drainRaf) cancelAnimationFrame(drainRaf);
    clearTimeout(quietTimer);
    if (bulkHidden) {
      bulkHidden = false;
      placeholder?.remove();
      $("chat").style.display = "";
    }
  };
  {
    const baseStop = stopMessages,
      stopExtras = watchRoomExtras(room);
    stopMessages = () => {
      baseStop();
      stopExtras();
    };
  }
  stopBlocked = onValue(ref(db, "rooms/" + room + "/blocked/" + uid), (s) => {
    if (s.val() === true) {
      joined = false;
      $("message").disabled = true;
      $("send").disabled = true;
      $("fileInput").disabled = true;
      $("galleryInput").disabled = true;
      status("관리자에 의해 이 방에서 차단되었습니다.");
      if (stopMessages) stopMessages();
      showBlockedScreen(roomTitle);
    }
  });
  $("message").disabled = false;
  $("send").disabled = false;
  $("fileInput").disabled = false;
  $("galleryInput").disabled = false;
  roomCredentialsDirty = false;
  updateJoinButton();
  status("입장 완료 · 채팅 기록 및 새 메시지를 실시간으로 수신합니다.");
  const saved = getUserState();
  if (saved && saved.roomCode === room && Number.isFinite(saved.scrollTop)) {
    afterInitialLoad(() => {
      $("chat").scrollTop = saved.scrollTop;
    });
  }
  try {
    $("message").focus({ preventScroll: true });
  } catch {
    $("message").focus();
  }
}

$("createRoom").onclick = async () => {
  const name = $("roomName").value.trim().replace(/\s+/g, " ").slice(0, 48),
    password = $("roomPassword").value;
  if (nicknameBlocked()) return;
  if (!name) {
    status("방 이름을 입력해 주세요.");
    return;
  }
  if (!password) {
    status("방 비밀번호를 입력해 주세요.");
    return;
  }
  if (password !== $("roomPasswordConfirm").value) {
    status("비밀번호 확인이 일치하지 않습니다.");
    return;
  }
  const btn = $("createRoom");
  btn.disabled = true;
  status("방 만드는 중…");
  let code = "",
    stage = "로그인 확인";
  try {
    await authReady();
    stage = "방 생성 차단 설정 확인";
    const blockSnap = await get(ref(db, "config/roomCreationBlocked"));
    if (blockSnap.val() === true && !isAdmin) throw new Error("관리자가 방 생성을 차단했습니다.");
    const found = await findRoom(name);
    code = await roomKeyFromName(name);
    if (found.renamed || found.code !== code)
      throw new Error("같은 이름의 방이 이미 존재하거나 이전에 쓰던 이름입니다. 다른 방 이름을 사용해 주세요.");
    const infoRef = ref(db, "rooms/" + code + "/info");
    const passwordHash = await digest(password);
    const uid = auth.currentUser.uid;
    const info = { name, createdAt: Date.now(), createdBy: uid };
    stage = "기존 방 확인 (rooms/" + code + "/info)";
    const existingInfoSnap = await get(infoRef);
    if (existingInfoSnap.exists()) {
      const existingInfo = existingInfoSnap.val() || {};
      if (!isAdmin && existingInfo.createdBy !== uid)
        throw new Error("같은 이름의 방이 이미 존재합니다. 다른 방 이름을 사용해 주세요.");
      // 이전 생성 시 info만 저장되고 다음 단계에서 실패한 방은 재시도할 수 있게 합니다.
      stage = "기존 방 입장 권한 확인 (rooms/" + code + "/accessProof)";
      try {
        await set(ref(db, "rooms/" + code + "/accessProof/" + uid), passwordHash);
      } catch (proofError) {
        // credentials가 아직 없는 불완전 생성 상태일 때만 아래 신규 저장이 성공합니다.
        stage = "비밀번호 해시 저장 (rooms/" + code + "/credentials)";
        await set(ref(db, "rooms/" + code + "/credentials"), { passwordHash });
        stage = "방 입장 권한 확인 (rooms/" + code + "/accessProof)";
        await set(ref(db, "rooms/" + code + "/accessProof/" + uid), passwordHash);
      }
    } else {
      // 신규 방은 info 생성 규칙의 조건(createdBy=현재 UID)을 그대로 만족시킵니다.
      stage = "방 정보 저장 (rooms/" + code + "/info)";
      await set(infoRef, info);
      stage = "비밀번호 해시 저장 (rooms/" + code + "/credentials)";
      await set(ref(db, "rooms/" + code + "/credentials"), { passwordHash });
      stage = "방 입장 권한 확인 (rooms/" + code + "/accessProof)";
      await set(ref(db, "rooms/" + code + "/accessProof/" + uid), passwordHash);
    }
    stage = "방 화면 연결";
    await attachRoom(code, name);
    $("createRoom").classList.add("hidden");
    $("roomPasswordConfirm").classList.add("hidden");
    status("방 생성 완료. 설정한 비밀번호로 입장할 수 있습니다.");
  } catch (e) {
    status("방 생성 실패 [" + stage + "]: " + (e?.code ? e.code + " · " : "") + e.message);
  } finally {
    btn.disabled = false;
  }
};
$("joinRoom").onclick = async () => {
  const name = $("roomName").value.trim().replace(/\s+/g, " ").slice(0, 48),
    password = $("roomPassword").value;
  if (nicknameBlocked()) return;
  if (!name) {
    status("방 이름을 입력해 주세요.");
    return;
  }
  if (!password) {
    status("방 비밀번호를 입력해 주세요.");
    return;
  }
  const btn = $("joinRoom");
  btn.disabled = true;
  let joinStage = "Firebase 로그인 확인";
  status("방 확인 중…");
  try {
    await authReady();
    joinStage = "방 이름으로 방 ID 계산";
    const { code, info: found, renamed } = await findRoom(name);
    if (joined && code === room) {
      status("이미 이 방에 입장해 있습니다.");
      return;
    }
    joinStage = "방 정보 읽기 (rooms/방ID/info)";
    if (renamed) throw new Error("이름이 바뀐 방입니다. 새 이름으로 입장해 주세요.");
    if (!found) throw new Error("해당 방이 없습니다. 방 이름을 확인하거나 먼저 방을 만들어 주세요.");
    const info = found;
    if (info.private === true && !isAdmin) throw new Error("비공개 방입니다. 관리자만 입장할 수 있습니다.");
    joinStage = "차단 여부 확인 (rooms/방ID/blocked/UID)";
    const blocked = await get(ref(db, "rooms/" + code + "/blocked/" + auth.currentUser.uid));
    if (blocked.val() === true) {
      showBlockedScreen(String(info.name || name));
      return;
    }
    joinStage = "비밀번호 입장 증명 저장 (rooms/방ID/accessProof/UID)";
    const passwordHash = await digest(password);
    try {
      await set(ref(db, "rooms/" + code + "/accessProof/" + auth.currentUser.uid), passwordHash);
    } catch (proofError) {
      if (
        proofError?.code === "PERMISSION_DENIED" ||
        String(proofError?.message || "")
          .toLowerCase()
          .includes("permission")
      )
        throw new Error(
          "Firebase 권한 거부: accessProof 쓰기가 거부됐습니다. 현재 로그인 UID와 accessProof 쓰기 규칙을 확인하세요. (" +
            (proofError.code || proofError.message) +
            ")",
        );
      throw new Error(
        "방 이름 또는 비밀번호가 올바르지 않습니다. (" +
          (proofError?.code || proofError?.message || "입장 증명 실패") +
          ")",
      );
    }
    joinStage = "방 멤버 등록 (rooms/방ID/members/UID)";
    await attachRoom(code, String(info.name || name).slice(0, 48));
    $("createRoom").classList.add("hidden");
    $("roomPasswordConfirm").classList.add("hidden");
  } catch (e) {
    if (e.message.includes("해당 방이 없습니다")) {
      $("createRoom").classList.remove("hidden");
      $("roomPasswordConfirm").classList.remove("hidden");
      status("방이 없습니다. 비밀번호를 한 번 더 입력한 뒤 Enter를 누르면 방이 생성됩니다.");
      $("roomPasswordConfirm").focus();
    } else
      status(
        "입장 실패 [" +
          joinStage +
          "]: " +
          (e?.code ? e.code + " · " : "") +
          e.message +
          " (해당 단계의 Firebase Realtime Database 규칙을 확인하세요.)",
      );
  } finally {
    btn.disabled = false;
    updateJoinButton();
  }
};
$("roomPassword").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    roomCredentialsDirty = true;
    updateJoinButton();
    if (!$("joinRoom").disabled) $("joinRoom").click();
  }
});
$("roomPasswordConfirm").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && !$("roomPasswordConfirm").classList.contains("hidden")) {
    e.preventDefault();
    if (!$("createRoom").disabled) $("createRoom").click();
  }
});
const sendHistoryByUid = new Map();
function normalizedMessage(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
function repeatedLongSegment(text) {
  const chars = Array.from(normalizedMessage(text));
  if (chars.length < 300) return false;
  const threshold = 300,
    maxPeriod = Math.min(150, Math.floor(chars.length / 2));
  for (let period = 1; period <= maxPeriod; period++) {
    let run = 0;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === chars[i - period]) run++;
      else run = 0;
      if (run >= threshold - period) return true;
    }
  }
  return false;
}
function checkSpamBeforeSend(text, uid) {
  const now = Date.now(),
    history = (sendHistoryByUid.get(uid) || []).filter((x) => now - x.time < 60000);
  if (text.length > 5000) return "메시지는 최대 5,000자까지 보낼 수 있습니다.";
  if (repeatedLongSegment(text))
    return "한 메시지 안에 300자 이상 반복되는 동일 문자·문구가 감지되어 전송을 제한했습니다.";
  if (history.filter((x) => now - x.time < 10000).length >= 5)
    return "메시지를 너무 빠르게 보내고 있습니다. 10초 정도 기다려 주세요.";
  if (history.length >= 20) return "1분 메시지 전송 한도에 도달했습니다. 잠시 기다려 주세요.";
  history.push({ time: now, text: normalizedMessage(text) });
  sendHistoryByUid.set(uid, history);
  return "";
}
// 서버 규칙은 windowStart가 서버 시각 기준 ±30초 이내이고 서버 시각보다 미래가 아닐 것을 요구한다.
// 컴퓨터 시계가 서버보다 빠르거나 어긋나 있으면 거부되므로, Firebase가 알려주는 서버 시각 차이로 보정한다.
let serverClockOffset = 0;
onValue(
  ref(db, ".info/serverTimeOffset"),
  (s) => {
    const v = s.val();
    if (typeof v === "number") serverClockOffset = v;
  },
  () => {},
);
async function reserveServerMessageSlot(roomId, uid) {
  const rateRef = ref(db, "rooms/" + roomId + "/rateLimits/" + uid);
  const result = await runTransaction(
    rateRef,
    (current) => {
      const now = Date.now() + serverClockOffset;
      if (
        !current ||
        typeof current.windowStart !== "number" ||
        typeof current.count !== "number" ||
        now - current.windowStart >= 10000
      )
        return { windowStart: now, count: 1 };
      if (current.count >= 5) return;
      return { windowStart: current.windowStart, count: current.count + 1 };
    },
    { applyLocally: false },
  );
  return result.committed;
}
$("send").addEventListener("pointerdown", (e) => {
  if (document.activeElement === $("message")) e.preventDefault();
});
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("message"),
    rawText = input.value,
    text = rawText.trim(),
    files = [...selectedFiles],
    targetRoom = room;
  if (!joined || !targetRoom || (!text && !files.length)) return;
  if (nicknameBlocked()) return;
  if (text.length > 5000) {
    status("메시지는 최대 5,000자까지 보낼 수 있습니다.");
    return;
  }
  if (files.length > 5) {
    status("한 번에 최대 5개 파일까지 첨부할 수 있습니다.");
    return;
  }
  if (files.some((file) => !allowedFile(file) || file.size > 5 * 1024 * 1024)) {
    status("허용된 파일 형식이며 각 파일은 5MB 이하만 첨부할 수 있습니다.");
    return;
  }
  const sendButton = $("send"),
    wasInputFocused = document.activeElement === input;
  sendButton.disabled = true;
  input.value = "";
  resizeComposer();
  stopTyping();
  let attachments = [],
    sendStage = files.length ? "첨부 파일 저장" : "메시지 저장";
  try {
    await authReady();
    if (!auth.currentUser?.uid)
      throw new Error("Firebase 로그인이 확인되지 않았습니다. 페이지를 새로고침한 뒤 다시 입장해 주세요.");
    const spamReason = checkSpamBeforeSend(text, auth.currentUser.uid);
    if (spamReason) {
      if (!input.value) input.value = rawText;
      sendButton.disabled = false;
      status(spamReason);
      return;
    }
    if (!isAdmin) {
      const slot = await reserveServerMessageSlot(targetRoom, auth.currentUser.uid);
      if (!slot) {
        if (!input.value) input.value = rawText;
        sendButton.disabled = false;
        status("메시지를 너무 빠르게 보내고 있습니다. 10초 동안 최대 5개까지 보낼 수 있어요.");
        return;
      }
    }
    if (!joined || room !== targetRoom) throw new Error("채팅방 연결이 변경되었습니다. 다시 입장해 주세요.");
    if (files.length) {
      status(files.length + "개 파일을 업로드하는 중…");
      for (const file of files) {
        const id = push(ref(db, "attachments")).key;
        const base64 = toBase64(await file.arrayBuffer());
        const record = {
          data: base64,
          name: file.name.slice(0, 180),
          type: file.type || "application/octet-stream",
          size: file.size,
          room: targetRoom,
          uploadedBy: auth.currentUser.uid,
          uploadedAt: Date.now(),
        };
        const preview = await makeImagePreview(file);
        const attachmentRef = ref(db, "attachments/" + id);
        if (preview) {
          try {
            await set(attachmentRef, { ...record, preview });
          } catch (previewErr) {
            if (!isPermissionError(previewErr)) throw previewErr;
            await set(attachmentRef, record);
          }
        } else await set(attachmentRef, record);
        attachments.push({
          attachmentId: id,
          attachmentName: file.name.slice(0, 180),
          attachmentType: file.type || "application/octet-stream",
          attachmentSize: file.size,
        });
      }
    }
    sendStage = "메시지 저장";
    const messageRef = push(ref(db, "rooms/" + targetRoom + "/messages"));
    await set(messageRef, {
      uid: auth.currentUser.uid,
      nickname: $("nickname").value.trim().slice(0, 24) || (isAdmin ? "관리자" : "익명"),
      ...(isAdmin && !$("nickname").value.trim() ? { admin: true } : {}),
      text: text.slice(0, 5000),
      timestamp: serverTimestamp(),
      ...(replyTarget
        ? {
            replyTo: {
              key: replyTarget.key,
              uid: replyTarget.uid,
              nickname: replyTarget.nickname,
              text: replyTarget.text,
            },
          }
        : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(attachments[0] || {}),
    });
    if (files.length) {
      selectedFiles = [];
      $("fileInput").value = "";
      $("galleryInput").value = "";
      updatePendingFiles();
    }
    clearReplyTarget();
    status("전송 완료 · 서버에 저장되었습니다.");
  } catch (err) {
    if (!input.value) input.value = rawText;
    const code = String(err?.code || "");
    if (code.includes("PERMISSION_DENIED") || String(err?.message || "").includes("Permission denied")) {
      status(
        "서버 권한 거부(PERMISSION_DENIED): " +
          sendStage +
          " 권한이 Firebase에서 차단됐습니다. Realtime Database 규칙에서 " +
          (sendStage === "첨부 파일 저장" ? "attachments 경로" : "rooms/" + targetRoom + "/messages 경로") +
          "의 쓰기 권한과 익명 로그인(auth != null)을 확인하세요. 입력한 메시지는 복구했습니다.",
      );
    } else {
      status(
        "전송 실패: " +
          (code ? code + " · " : "") +
          (err?.message || String(err)) +
          " · 입력한 메시지는 복구했습니다. 로그인 상태와 네트워크를 확인하세요.",
      );
    }
  } finally {
    sendButton.disabled = false;
    input.disabled = !joined;
    if (wasInputFocused && joined)
      requestAnimationFrame(() => {
        try {
          input.focus({ preventScroll: true });
        } catch {
          input.focus();
        }
      });
  }
});
let selectedFiles = [];
function updatePendingFiles() {
  const bar = $("pendingFileBar"),
    prevBarHeight = bar.classList.contains("hidden") ? 0 : bar.offsetHeight;
  const info = $("fileInfo");
  info.textContent = selectedFiles.map((f) => f.name + " · " + formatSize(f.size)).join(" / ");
  bar.classList.toggle("hidden", !selectedFiles.length);
  $("form").style.setProperty("--pfh", bar.offsetHeight + "px");
  if (!bar.classList.contains("hidden") && bar.offsetHeight > prevBarHeight)
    requestAnimationFrame(() => requestAnimationFrame(keepComposerInViewAfterAttach));
}
// 첨부 표시가 생기거나 커져 입력창이 화면 아래로 밀렸을 때만, 밀린 만큼 페이지를 즉시 내린다. (위로는 절대 올리지 않음)
function keepComposerInViewAfterAttach() {
  if (window.__linkPageScrolling?.()) {
    window.addEventListener("linkscrollsettle", keepComposerInViewAfterAttach, { once: true });
    return;
  }
  const sc = document.scrollingElement || document.documentElement;
  if (sc.scrollTop < 0 || sc.scrollTop + window.innerHeight > sc.scrollHeight + 1) return; // 바운스(오버스크롤) 중에는 건드리지 않음
  const vv = window.visualViewport,
    bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const delta = $("form").getBoundingClientRect().bottom + 12 - bottom;
  if (delta > 1) window.scrollBy({ top: delta, left: 0, behavior: "instant" });
}
function addSelectedFiles(input) {
  const incoming = [...(input.files || [])];
  let added = 0,
    exceeded = false;
  for (const f of incoming) {
    if (selectedFiles.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified))
      continue;
    if (selectedFiles.length >= 5) {
      exceeded = true;
      continue;
    }
    selectedFiles.push(f);
    added++;
  }
  if (exceeded) status("첨부는 한 번에 최대 5개까지 가능합니다. 먼저 선택한 5개까지만 첨부 목록에 추가했습니다.");
  input.value = "";
  updatePendingFiles();
}
$("galleryInput").addEventListener("change", () => addSelectedFiles($("galleryInput")));
$("fileInput").addEventListener("change", () => addSelectedFiles($("fileInput")));
const attachChoiceMenu = { el: null, close: null, reposition: null };
function closeAttachChoiceMenu() {
  if (!attachChoiceMenu.el) return;
  attachChoiceMenu.el.remove();
  attachChoiceMenu.el = null;
  if (attachChoiceMenu.close) document.removeEventListener("pointerdown", attachChoiceMenu.close, true);
  if (attachChoiceMenu.reposition) {
    window.removeEventListener("resize", attachChoiceMenu.reposition);
    window.removeEventListener("scroll", attachChoiceMenu.reposition, true);
    if (window.visualViewport) {
      visualViewport.removeEventListener("resize", attachChoiceMenu.reposition);
      visualViewport.removeEventListener("scroll", attachChoiceMenu.reposition);
    }
  }
  attachChoiceMenu.close = null;
  attachChoiceMenu.reposition = null;
}
function positionAttachChoiceMenu() {
  const menu = attachChoiceMenu.el,
    button = $("attachBtn");
  if (!menu || !button) return;
  const rect = button.getBoundingClientRect(),
    vv = window.visualViewport;
  const leftEdge = vv ? Math.max(8, vv.offsetLeft + 8) : 8,
    rightEdge = vv ? Math.min(window.innerWidth - 8, vv.offsetLeft + vv.width - 8) : window.innerWidth - 8,
    topEdge = vv ? Math.max(8, vv.offsetTop + 8) : 8,
    bottomEdge = vv ? Math.min(window.innerHeight - 8, vv.offsetTop + vv.height - 8) : window.innerHeight - 8;
  const width = Math.min(220, Math.max(0, rightEdge - leftEdge));
  menu.style.width = width + "px";
  const height = menu.offsetHeight;
  let left = Math.min(Math.max(rect.left, leftEdge), rightEdge - width);
  let top = rect.top - height - 9;
  if (top < topEdge) top = rect.bottom + 9;
  if (top + height > bottomEdge) top = Math.max(topEdge, bottomEdge - height);
  menu.style.left = Math.round(left) + "px";
  menu.style.top = Math.round(top) + "px";
}
$("attachBtn").onclick = () => {
  if (!joined) return;
  closeAttachChoiceMenu();
  const menu = document.createElement("div");
  menu.className = "attach-choice-menu";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "첨부 방식 선택");
  const make = (label, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "secondary";
    b.textContent = label;
    b.onclick = () => {
      closeAttachChoiceMenu();
      fn();
    };
    return b;
  };
  menu.append(
    make("갤러리", () => $("galleryInput").click()),
    make("파일", () => $("fileInput").click()),
  );
  document.body.append(menu);
  attachChoiceMenu.el = menu;
  positionAttachChoiceMenu();
  attachChoiceMenu.close = (e) => {
    if (!menu.contains(e.target) && e.target !== $("attachBtn")) closeAttachChoiceMenu();
  };
  attachChoiceMenu.reposition = () => positionAttachChoiceMenu();
  setTimeout(() => {
    if (attachChoiceMenu.el === menu) document.addEventListener("pointerdown", attachChoiceMenu.close, true);
  }, 0);
  window.addEventListener("resize", attachChoiceMenu.reposition);
  window.addEventListener("scroll", attachChoiceMenu.reposition, true);
  if (window.visualViewport) {
    visualViewport.addEventListener("resize", attachChoiceMenu.reposition);
    visualViewport.addEventListener("scroll", attachChoiceMenu.reposition);
  }
};
// 파일 선택창이 닫힌 뒤 입력창에 포커스가 남는 현상 완화
for (const fi of [$("fileInput"), $("galleryInput")]) {
  const unfocus = () => {
    try {
      fi.blur();
    } catch (_) {}
  };
  fi.addEventListener("change", () => setTimeout(unfocus, 0));
  fi.addEventListener("cancel", unfocus);
  window.addEventListener("focus", () => setTimeout(unfocus, 0));
}
$("clearFile").onclick = () => {
  selectedFiles = [];
  $("fileInput").value = "";
  $("galleryInput").value = "";
  updatePendingFiles();
};
const savedTheme = localStorage.getItem("link-theme") === "dark" ? "dark" : "light";
document.body.classList.toggle("dark", savedTheme === "dark");
function updateThemeButton() {
  const dark = document.body.classList.contains("dark");
  $("themeToggle").innerHTML = dark
    ? '<svg class="theme-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.65 6.05 6.55.55-4.98 4.28 1.5 6.38L12 16.7l-5.72 3.36 1.5-6.38L2.8 9.4l6.55-.55z"/></svg>'
    : '<svg class="theme-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.1A8.6 8.6 0 0 1 8.9 3.8a8.8 8.8 0 1 0 11.3 11.3Z" fill="currentColor"/></svg>';
  $("themeToggle").setAttribute("aria-label", dark ? "라이트 모드로 전환" : "다크 모드로 전환");
  $("themeToggle").title = dark ? "라이트 모드로 전환" : "다크 모드로 전환";
}
updateThemeButton();
$("themeToggle").onclick = () => {
  const dark = document.body.classList.toggle("dark");
  localStorage.setItem("link-theme", dark ? "dark" : "light");
  updateThemeButton();
};

$("message").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  const vv = window.visualViewport,
    softwareKeyboardOpen = !!vv && vv.height < window.innerHeight - 100;
  if (softwareKeyboardOpen) return; // 터치 키보드 Enter는 줄바꿈
  e.preventDefault();
  $("form").requestSubmit();
});
function resizeComposer() {
  const input = $("message");
  input.style.height = "48px";
  const next = Math.min(140, Math.max(48, input.scrollHeight));
  input.style.height = next + "px";
  input.scrollTop = input.scrollHeight;
  if (document.activeElement === input) revealComposer();
}
$("message").addEventListener("input", resizeComposer);
$("message").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.shiftKey) requestAnimationFrame(resizeComposer);
});
// 관리자 모드는 Firebase Auth 이메일/비밀번호 계정과 /admins/{uid}=true 등록을 요구합니다.
async function loadAdminSecuritySetting() {
  try {
    const snap = await get(ref(db, "config/adminSecurityEnhanced"));
    adminSecurityEnhanced = snap.val() === true;
    adminSecuritySettingLoaded = true;
    const button = $("toggleAdminSecurity");
    if (button) button.textContent = adminSecurityEnhanced ? "보안 강화 끄기" : "보안 강화 켜기";
    return true;
  } catch (e) {
    adminSecuritySettingLoaded = false;
    $("adminStatus").textContent = "보안 설정을 확인하지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.";
    return false;
  }
}
function resetAdminLoginChallenge() {
  adminLoginLogoTaps = 0;
  adminLoginChallengeReady = false;
  clearTimeout(adminLoginLogoTimer);
  adminLoginLogoTimer = null;
}
// "모든 기기 로그아웃": 이 시각보다 먼저 로그인한 관리자 세션은 규칙과 화면 양쪽에서 끊는다.
async function adminRevokedBefore() {
  try {
    return Number((await get(ref(db, "config/adminRevokedBefore"))).val()) || 0;
  } catch (e) {
    return 0; // 새 규칙을 게시하기 전에는 읽을 수 없다.
  }
}
async function adminSessionRevoked(revokedBefore) {
  const u = auth.currentUser;
  if (!revokedBefore || !u?.email) return false;
  const { claims } = await u.getIdTokenResult();
  return Number(claims.auth_time) * 1000 <= revokedBefore;
}
async function endRevokedAdminSession() {
  isAdmin = false;
  await signOut(auth);
  location.reload();
}
let adminRevocationWatched = false;
function watchAdminRevocation() {
  if (adminRevocationWatched) return;
  adminRevocationWatched = true;
  onValue(
    ref(db, "config/adminRevokedBefore"),
    async (snap) => {
      if (await adminSessionRevoked(Number(snap.val()) || 0)) await endRevokedAdminSession();
    },
    () => {
      adminRevocationWatched = false;
    },
  );
}
async function adminCheck() {
  isAdmin = false;
  const u = auth.currentUser;
  if (!u || !u.email) return false;
  const snap = await get(ref(db, "admins/" + u.uid));
  isAdmin = snap.val() === true;
  if (isAdmin && (await adminSessionRevoked(await adminRevokedBefore()))) {
    await endRevokedAdminSession();
    return false;
  }
  if (isAdmin) watchAdminRevocation();
  document.body.classList.toggle("admin-mode", isAdmin);
  $("adminPanel").classList.toggle("hidden", !isAdmin);
  $("adminLogout").classList.toggle("hidden", !isAdmin);
  $("adminLoginPanel").classList.toggle("hidden", isAdmin);
  $("adminStatus").textContent = isAdmin ? "관리자 인증 완료" : "이 계정은 관리자 권한이 없습니다.";
  if (isAdmin) {
    await refreshAdminRooms();
    await loadAdminSecuritySetting();
  }
  return isAdmin;
}
$("toggleAdminSecurity").onclick = async () => {
  if (!isAdmin) return;
  const button = $("toggleAdminSecurity"),
    next = !adminSecurityEnhanced;
  button.disabled = true;
  try {
    await set(ref(db, "config/adminSecurityEnhanced"), next);
    adminSecurityEnhanced = next;
    adminSecuritySettingLoaded = true;
    button.textContent = next ? "보안 강화 끄기" : "보안 강화 켜기";
    status(
      next
        ? "보안 강화가 켜졌습니다. 다음 관리자 로그인부터 적용됩니다."
        : "보안 강화가 꺼졌습니다. 다음 관리자 로그인부터 적용됩니다.",
    );
  } catch (e) {
    status("보안 설정 변경 실패: " + e.message);
  } finally {
    button.disabled = false;
  }
};
$("adminLogin").onclick = async () => {
  const pw = $("adminPassword").value;
  if (!pw) {
    $("adminStatus").textContent = "관리자 코드를 입력하세요.";
    return;
  }
  if (!adminSecuritySettingLoaded) {
    if (!(await loadAdminSecuritySetting())) return;
  }
  if (adminSecurityEnhanced && !adminLoginChallengeReady) {
    // 보안 강화 확인 절차는 유지하되, 입력란 주변에 안내 문구는 표시하지 않습니다.
    return;
  }
  resetAdminLoginChallenge();
  try {
    if (auth.currentUser) await signOut(auth);
    await signInWithEmailAndPassword(auth, ADMIN_EMAIL, pw);
    if (!(await adminCheck())) {
      status("관리자 UID가 /admins에 등록되어 있지 않습니다.");
    } else status("관리자 로그인 완료.");
  } catch (e) {
    $("adminPassword").value = "";
    resetAdminLoginChallenge();
    $("adminStatus").textContent = "로그인 실패: " + e.message;
  }
};

$("adminPassword").addEventListener("input", () => {
  if (adminSecurityEnhanced) resetAdminLoginChallenge();
});
$("adminPassword").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("adminLogin").click();
  }
});
$("cancelAdminMode").onclick = async () => {
  try {
    if (auth.currentUser?.email) await signOut(auth);
    isAdmin = false;
    document.body.classList.remove("admin-mode");
    $("adminPanel").classList.add("hidden");
    $("adminLoginPanel").classList.add("hidden");
    $("adminLogout").classList.add("hidden");
    $("adminPassword").value = "";
    resetAdminLoginChallenge();
    $("adminStatus").textContent = "관리자 모드가 취소되었습니다.";
    resetProvisionalMode();
    clearTimeout(adminEntryDelay);
    adminEntryDelay = null;
    await authReady();
  } catch (e) {
    $("adminStatus").textContent = "관리자 모드 취소 실패: " + e.message;
  }
};
$("logoutAllDevices").onclick = async () => {
  if (!isAdmin) return;
  if (!confirm("이 기기를 포함한 모든 기기에서 관리자 로그아웃할까요?")) return;
  try {
    await set(ref(db, "config/adminRevokedBefore"), serverTimestamp());
  } catch (e) {
    status("모든 기기 로그아웃 실패: Firebase에 새 규칙을 게시했는지 확인하세요. " + e.message);
    return;
  }
  await endRevokedAdminSession();
};
$("adminLogout").onclick = async () => {
  try {
    await signOut(auth);
    isAdmin = false;
    document.body.classList.remove("admin-mode");
    $("adminPanel").classList.add("hidden");
    $("adminLoginPanel").classList.add("hidden");
    $("adminLogout").classList.add("hidden");
    $("adminPassword").value = "";
    resetAdminLoginChallenge();
    $("adminStatus").textContent = "로그아웃되었습니다.";
    await signInAnonymously(auth);
  } catch (e) {
    status("로그아웃 실패: " + e.message);
  }
};
$("toggleAdminPanel").onclick = () => {
  const panel = $("adminPanel"),
    collapsed = panel.classList.toggle("admin-collapsed");
  $("toggleAdminPanel").textContent = collapsed ? "관리자 메뉴 펼치기" : "관리자 메뉴 접기";
  $("toggleAdminPanel").setAttribute("aria-expanded", String(!collapsed));
};
async function refreshAdminRooms() {
  if (!isAdmin) return;
  try {
    const snap = await get(ref(db, "rooms")),
      sel = $("adminRoomSelect"),
      prevRoom = sel.value,
      preferredRoom = prevRoom || (joined && room ? room : "");
    sel.replaceChildren(new Option("관리할 방 선택", ""));
    snap.forEach((ch) => {
      const info = ch.child("info").val() || {};
      sel.add(new Option(String(info.name || "이름 없는 방") + (info.private === true ? " 🔒" : ""), ch.key));
    });
    if (preferredRoom && [...sel.options].some((o) => o.value === preferredRoom)) sel.value = preferredRoom;
    refreshAdminRoomState();
    await repairAliases(snap);
    const b = await get(ref(db, "config/roomCreationBlocked"));
    $("toggleRoomBlock").textContent = b.val() === true ? "방 생성 차단 해제" : "방 생성 차단";
  } catch (e) {
    $("adminStatus").textContent = "방 목록 조회 실패: " + e.message;
  }
}
async function repairAliases(rooms) {
  const list = [];
  rooms.forEach((ch) => {
    list.push([ch.key, ch.child("info/name").val()]);
  });
  for (const [key, name] of list) {
    if (!name) continue;
    const alias = await roomKeyFromName(String(name));
    if (alias === key || rooms.child(alias + "/info").exists() || (await readAlias(alias))) continue;
    try {
      await set(ref(db, "roomAliases/" + alias), key);
    } catch (_) {
      return; // 규칙을 아직 게시하지 않음
    }
  }
}
$("refreshRooms").onclick = refreshAdminRooms;
async function refreshAdminRoomState() {
  const c = $("adminRoomSelect").value,
    btn = $("toggleRoomPrivate");
  if (!c) {
    btn.textContent = "비공개로 전환";
    return;
  }
  try {
    const snap = await get(ref(db, "rooms/" + c + "/info/private")),
      p = snap.val() === true;
    btn.textContent = p ? "공개로 전환" : "비공개로 전환";
  } catch (e) {
    status("공개 상태 조회 실패: " + e.message);
  }
}
$("adminRoomSelect").addEventListener("change", () => {
  closeAdminRoomRename();
  refreshAdminRoomState();
});
$("adminEnterRoom").onclick = async () => {
  const c = $("adminRoomSelect").value;
  if (!isAdmin || !c) {
    status("입장할 방을 먼저 선택하세요.");
    return;
  }
  try {
    await authReady();
    const snap = await get(ref(db, "rooms/" + c + "/info")),
      info = snap.val() || {};
    await attachRoom(c, String(info.name || c).slice(0, 48));
    status("관리자 권한으로 입장했습니다. (비밀번호 입력 생략)");
    $("chat").scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (e) {
    status(
      "관리자 입장 실패: " +
        e.message +
        " · Firebase 규칙에서 관리자의 members 쓰기와 messages 읽기 권한을 확인하세요.",
    );
  }
};
$("toggleRoomPrivate").onclick = async () => {
  const c = $("adminRoomSelect").value;
  if (!isAdmin || !c) {
    status("방을 먼저 선택하세요.");
    return;
  }
  try {
    const snap = await get(ref(db, "rooms/" + c + "/info/private")),
      next = snap.val() !== true;
    await update(ref(db, "rooms/" + c + "/info"), { private: next ? true : null });
    await refreshAdminRooms();
    $("adminRoomSelect").value = c;
    await refreshAdminRoomState();
    status(
      next
        ? "비공개로 전환했습니다. 이제 관리자만 이 방에 입장할 수 있습니다."
        : "공개로 전환했습니다. 방 비밀번호로 다시 입장할 수 있습니다.",
    );
  } catch (e) {
    status("공개 설정 변경 실패: " + e.message);
  }
};
$("toggleRoomBlock").onclick = async () => {
  if (!isAdmin) return;
  const button = $("toggleRoomBlock");
  const wasBlocked = button.textContent.trim() === "방 생성 차단 해제";
  const nextBlocked = !wasBlocked;
  // 버튼 문구와 색상 상태를 먼저 바꿔 서버 응답을 기다리는 지연을 없앱니다.
  button.textContent = nextBlocked ? "방 생성 차단 해제" : "방 생성 차단";
  button.dataset.blocked = String(nextBlocked);
  try {
    await set(ref(db, "config/roomCreationBlocked"), nextBlocked);
    status(nextBlocked ? "방 생성을 차단했습니다." : "방 생성 차단을 해제했습니다.");
  } catch (e) {
    button.textContent = wasBlocked ? "방 생성 차단 해제" : "방 생성 차단";
    button.dataset.blocked = String(wasBlocked);
    status("설정 변경 실패: " + e.message);
  }
};
function closeAdminRoomRename() {
  const panel = $("adminRoomRenamePanel"),
    button = $("renameAdminRoom");
  panel.classList.add("hidden");
  $("cancelAdminRoomRename").classList.add("hidden");
  $("adminNewRoomName").value = "";
  button.textContent = "방 이름 변경";
  button.setAttribute("aria-expanded", "false");
}
$("renameAdminRoom").onclick = async () => {
  const c = $("adminRoomSelect").value,
    panel = $("adminRoomRenamePanel"),
    button = $("renameAdminRoom");
  if (!isAdmin) return;
  if (!c) {
    status("방을 먼저 선택하세요.");
    return;
  }
  if (panel.classList.contains("hidden")) {
    panel.classList.remove("hidden");
    $("cancelAdminRoomRename").classList.remove("hidden");
    button.textContent = "변경 적용";
    button.setAttribute("aria-expanded", "true");
    $("adminNewRoomName").focus();
    return;
  }
  const n = $("adminNewRoomName").value.trim().replace(/\s+/g, " ").slice(0, 48);
  if (!n) {
    status("변경할 방 이름을 입력하세요.");
    $("adminNewRoomName").focus();
    return;
  }
  try {
    const newKey = await roomKeyFromName(n),
      oldName = (await get(ref(db, "rooms/" + c + "/info/name"))).val(),
      oldKey = await roomKeyFromName(String(oldName || "")),
      changes = { ["rooms/" + c + "/info/name"]: n };
    if (newKey !== c) {
      const other = await get(ref(db, "rooms/" + newKey + "/info")),
        taken = (await get(ref(db, "roomAliases/" + newKey))).val();
      if (other.exists() || (taken && taken !== c && (await get(ref(db, "rooms/" + taken + "/info"))).exists())) {
        status("이미 다른 방이 쓰고 있는 이름입니다.");
        return;
      }
      changes["roomAliases/" + newKey] = c;
    }
    if (oldKey !== c && oldKey !== newKey && (await readAlias(oldKey)) === c) changes["roomAliases/" + oldKey] = null;
    await update(ref(db), changes);
    closeAdminRoomRename();
    await refreshAdminRooms();
    status("방 이름을 변경했습니다.");
  } catch (e) {
    status(
      /permission/i.test(String(e.code || e.message))
        ? "변경 실패: Firebase 데이터베이스 규칙(roomAliases)을 먼저 게시해 주세요."
        : "변경 실패: " + e.message,
    );
  }
};
$("cancelAdminRoomRename").onclick = closeAdminRoomRename;
$("adminNewRoomName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("renameAdminRoom").click();
  }
  if (e.key === "Escape") closeAdminRoomRename();
});
$("toggleAdminRoomPasswordReset").onclick = () => {
  const panel = $("adminRoomPasswordResetPanel"),
    open = panel.classList.toggle("hidden") === false;
  $("toggleAdminRoomPasswordReset").setAttribute("aria-expanded", String(open));
  if (open) $("adminResetRoomPassword").focus();
};
$("cancelAdminRoomPasswordReset").onclick = () => {
  $("adminRoomPasswordResetPanel").classList.add("hidden");
  $("toggleAdminRoomPasswordReset").setAttribute("aria-expanded", "false");
  $("adminResetRoomPassword").value = "";
  $("adminResetRoomPasswordConfirm").value = "";
};
$("resetAdminRoomPassword").onclick = async () => {
  const c = $("adminRoomSelect").value,
    pw = $("adminResetRoomPassword").value,
    pw2 = $("adminResetRoomPasswordConfirm").value;
  if (!isAdmin || !c) {
    status("방을 먼저 선택하세요.");
    return;
  }
  if (!pw) {
    status("비밀번호를 입력하세요.");
    return;
  }
  if (pw !== pw2) {
    status("새 방 비밀번호 확인이 일치하지 않습니다.");
    return;
  }
  try {
    await set(ref(db, "rooms/" + c + "/credentials"), { passwordHash: await digest(pw) });
    $("adminResetRoomPassword").value = "";
    $("adminResetRoomPasswordConfirm").value = "";
    $("adminRoomPasswordResetPanel").classList.add("hidden");
    $("toggleAdminRoomPasswordReset").setAttribute("aria-expanded", "false");
    status("방 비밀번호를 재설정했습니다.");
  } catch (e) {
    status("재설정 실패: " + e.message);
  }
};
$("deleteAdminRoom").onclick = async () => {
  const c = $("adminRoomSelect").value;
  if (!isAdmin || !c || !(await linkConfirm("이 방의 메시지와 방 정보를 삭제할까요?", "삭제"))) return;
  try {
    const alias = await roomKeyFromName(String((await get(ref(db, "rooms/" + c + "/info/name"))).val() || ""));
    const aliased = alias !== c && (await readAlias(alias)) === c;
    await remove(ref(db, "rooms/" + c));
    if (aliased) await remove(ref(db, "roomAliases/" + alias));
    await refreshAdminRooms();
    $("adminMessages").replaceChildren();
    status("방을 삭제했습니다.");
  } catch (e) {
    status("방 삭제 실패: " + e.message);
  }
};
function updateAdminMessageSelectionUI() {
  const count = selectedAdminMessages.size,
    del = $("deleteSelectedAdminMessages"),
    cancel = $("cancelAdminMessageSelection");
  del.classList.toggle("hidden", count === 0);
  cancel.classList.toggle("hidden", !adminMessageSelectionMode);
  del.textContent = `선택한 메시지 삭제 (${count})`;
  $("adminMessages")
    .querySelectorAll(".admin-item[data-message-key]")
    .forEach((item) =>
      item.classList.toggle("admin-message-selected", selectedAdminMessages.has(item.dataset.messageKey)),
    );
}
function toggleAdminMessageSelection(key, item) {
  if (selectedAdminMessages.has(key)) selectedAdminMessages.delete(key);
  else selectedAdminMessages.add(key);
  adminMessageSelectionMode = true;
  item.classList.toggle("admin-message-selected", selectedAdminMessages.has(key));
  updateAdminMessageSelectionUI();
}
$("cancelAdminMessageSelection").onclick = () => {
  selectedAdminMessages.clear();
  adminMessageSelectionMode = false;
  updateAdminMessageSelectionUI();
};
$("selectAllAdminMessages").onclick = () => {
  const items = [...$("adminMessages").querySelectorAll(".admin-item[data-message-key]")].filter(
    (el) => !el.querySelector(".deleted-marker"),
  );
  if (!items.length) {
    status("선택할 메시지가 없습니다.");
    return;
  }
  const keys = items.map((el) => el.dataset.messageKey),
    all = keys.every((k) => selectedAdminMessages.has(k));
  selectedAdminMessages = new Set(all ? [] : keys);
  adminMessageSelectionMode = !all;
  updateAdminMessageSelectionUI();
  $("selectAllAdminMessages").textContent = all ? "모두 선택" : "모두 선택 해제";
};
$("deleteSelectedAdminMessages").onclick = async () => {
  if (!isAdmin || !adminRoom || !selectedAdminMessages.size) return;
  const keys = [...selectedAdminMessages];
  if (
    !(await linkConfirm(
      `선택한 메시지 ${keys.length}개를 삭제 처리할까요? 관리자 기록에는 삭제 내역이 남습니다.`,
      "삭제",
    ))
  )
    return;
  try {
    await Promise.all(
      keys.map(async (key) => {
        const messageRef = ref(db, "rooms/" + adminRoom + "/messages/" + key),
          snap = await get(messageRef),
          val = snap.val();
        if (!val || val.deleted) return;
        await update(messageRef, {
          deleted: true,
          deletedAt: Date.now(),
          deletedBy: auth.currentUser.uid,
          deletedByRole: "admin",
          deletedText: String(val.text || ""),
        });
      }),
    );
    selectedAdminMessages.clear();
    adminMessageSelectionMode = false;
    adminOldestKey = null;
    await loadAdminMessages(false);
    status(`${keys.length}개 메시지를 삭제 처리했습니다.`);
  } catch (e) {
    status("일괄 삭제 실패: " + e.message);
  }
};
async function loadAdminMessages(older = false) {
  if (!isAdmin) {
    status("관리자 로그인이 필요합니다.");
    return;
  }
  const c = $("adminRoomSelect").value;
  if (!c) {
    status("관리할 방을 선택하세요.");
    return;
  }
  adminRoom = c;
  status(older ? "이전 대화 기록을 불러오는 중…" : "대화 기록을 불러오는 중…");
  try {
    const messagesRef = ref(db, "rooms/" + c + "/messages");
    let q;
    if (older && adminOldestKey) q = query(messagesRef, orderByKey(), endAt(adminOldestKey), limitToLast(101));
    else q = query(messagesRef, orderByKey(), limitToLast(100));
    const snap = await get(q),
      arr = [];
    snap.forEach((ch) => {
      const val = ch.val();
      if (val && typeof val === "object" && val.kind !== "room-meta") arr.push({ key: ch.key, val });
    });
    if (older && arr.length && arr[arr.length - 1].key === adminOldestKey) arr.pop();
    if (arr.length) adminOldestKey = arr[0].key;
    const box = $("adminMessages");
    if (!older) {
      box.replaceChildren();
      selectedAdminMessages.clear();
      adminMessageSelectionMode = false;
      updateAdminMessageSelectionUI();
    }
    arr.reverse().forEach(({ key, val }) => {
      const item = document.createElement("div");
      item.className = "admin-item";
      const label = document.createElement("span");
      const sentAt = Number(val.timestamp);
      const sentDate = Number.isFinite(sentAt) && sentAt > 0 ? new Date(sentAt) : null;
      const timeText = sentDate
        ? sentDate.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })
        : "시간 정보 없음";
      const nickname = document.createElement("span");
      nickname.textContent = String(val.nickname || "익명");
      const time = document.createElement("button");
      time.type = "button";
      time.className = "admin-time";
      time.textContent = timeText;
      time.title = "눌러서 날짜 보기";
      time.setAttribute("aria-label", "시간을 누르면 작성 날짜를 볼 수 있습니다");
      let showDate = false;
      time.onclick = () => {
        if (!sentDate) return;
        showDate = !showDate;
        time.textContent = showDate
          ? `${sentDate.getFullYear()}.${String(sentDate.getMonth() + 1).padStart(2, "0")}.${String(sentDate.getDate()).padStart(2, "0")}`
          : timeText;
      };
      const content = document.createElement("div");
      content.className = "admin-message-content";
      if (val.deleted) {
        const marker = document.createElement("strong");
        marker.className = "deleted-marker";
        marker.textContent = val.deletedByRole === "admin" ? "[관리자에 의해 삭제된 메시지]" : "[삭제된 메시지]";
        content.append(marker);
        const old = document.createElement("div");
        old.textContent = "삭제 전 내용: " + String(val.deletedText ?? val.text ?? "");
        content.append(old);
      } else
        content.append(
          document.createTextNode(String(val.text || val.attachmentName || "[내용 없는 메시지]").slice(0, 5000)),
        );
      const adminAttachments = getMessageAttachments(val);
      adminAttachments.forEach((a) => {
        const fileBtn = document.createElement("button");
        fileBtn.type = "button";
        fileBtn.className = "secondary";
        fileBtn.style.marginTop = "10px";
        fileBtn.style.padding = "9px 13px";
        fileBtn.textContent =
          "첨부 열기: " + String(a.attachmentName).slice(0, 150) + " · " + formatSize(Number(a.attachmentSize) || 0);
        const fileView = document.createElement("div");
        fileView.className = "attachment-content";
        fileView.hidden = true;
        fileBtn.onclick = () => {
          if (fileView.hidden) {
            fileView.hidden = false;
            openAttachment(
              a.attachmentId,
              a.attachmentName,
              a.attachmentType || "application/octet-stream",
              Number(a.attachmentSize) || 0,
              fileView,
            );
          } else {
            fileView.hidden = true;
            fileView.replaceChildren();
          }
        };
        content.append(fileBtn, fileView);
      });
      const edits =
        val.editHistory && typeof val.editHistory === "object"
          ? Object.values(val.editHistory).sort((a, b) => (Number(a.editedAt) || 0) - (Number(b.editedAt) || 0))
          : [];
      if (edits.length) {
        const history = document.createElement("div");
        history.className = "edit-history";
        const heading = document.createElement("strong");
        heading.textContent = "수정 내역";
        history.append(heading);
        edits.forEach((entry, i) => {
          const row = document.createElement("div");
          row.textContent = `수정 ${i + 1} 전: ${String(entry?.text ?? "")}`;
          history.append(row);
        });
        const current = document.createElement("div");
        current.textContent =
          "최종 내용: " + String(val.deleted ? (val.deletedText ?? val.text ?? "") : val.text || "");
        history.append(current);
        content.append(history);
      }
      label.append(nickname, document.createTextNode(" · "), time);
      item.dataset.messageKey = key;
      const isHistoryMargin = (e) => !e.target.closest("button,a,.attachment-content");
      item.addEventListener("click", (e) => {
        if (adminLongPressTriggered) {
          adminLongPressTriggered = false;
          return;
        }
        if (!isHistoryMargin(e) || val.deleted) return;
        toggleAdminMessageSelection(key, item);
      });
      let adminHoldStartedInMargin = false;
      item.addEventListener("pointerdown", (e) => {
        if (!isHistoryMargin(e) || val.deleted) return;
        adminHoldStartedInMargin = !content.contains(e.target);
        if (adminHoldStartedInMargin && (e.pointerType === "touch" || e.pointerType === "pen")) e.preventDefault();
        if (adminMessageSelectionMode) {
          adminLongPressTriggered = false;
          return;
        }
        clearTimeout(adminLongPressTimer);
        adminLongPressTimer = setTimeout(() => {
          const selection = window.getSelection?.();
          if (
            !adminHoldStartedInMargin &&
            selection &&
            String(selection).length &&
            (item.contains(selection.anchorNode) || item.contains(selection.focusNode))
          )
            return;
          if (
            adminHoldStartedInMargin &&
            selection &&
            String(selection).length &&
            (item.contains(selection.anchorNode) || item.contains(selection.focusNode))
          )
            selection.removeAllRanges();
          if (!adminMessageSelectionMode) {
            adminLongPressTriggered = true;
            adminMessageSelectionMode = true;
            toggleAdminMessageSelection(key, item);
          }
        }, 520);
      });
      const clearAdminLongPress = () => {
        clearTimeout(adminLongPressTimer);
        adminLongPressTimer = null;
      };
      item.addEventListener("pointerup", clearAdminLongPress);
      item.addEventListener("pointerleave", clearAdminLongPress);
      item.addEventListener("pointercancel", clearAdminLongPress);
      item.addEventListener("contextmenu", (e) => {
        if (isHistoryMargin(e) && !val.deleted) {
          e.preventDefault();
          if (!adminLongPressTriggered && !adminMessageSelectionMode) {
            adminLongPressTriggered = true;
            adminMessageSelectionMode = true;
            toggleAdminMessageSelection(key, item);
          }
        }
      });
      item.append(label, content);
      box.append(item);
      if (selectedAdminMessages.has(key)) item.classList.add("admin-message-selected");
    });
    $("olderAdminMessages").disabled = arr.length < 100;
    if (!arr.length && !older) {
      box.textContent = "표시할 메시지가 없습니다.";
      status(
        "선택한 방에 메시지가 없거나 조회 권한이 없습니다. Firebase 규칙에서 rooms/방ID/messages 읽기를 허용해야 합니다.",
      );
    } else status(`${arr.length}개 메시지를 불러왔습니다.`);
  } catch (e) {
    $("adminMessages").textContent = "대화 기록을 불러오지 못했습니다.";
    status(
      "메시지 조회 실패: " +
        (e?.code ? e.code + " · " : "") +
        e.message +
        " · Firebase Realtime Database의 rooms/선택한방/messages 읽기 권한을 확인하세요.",
    );
  }
}
$("loadAdminMessages").onclick = () => {
  adminOldestKey = null;
  loadAdminMessages(false);
};
$("olderAdminMessages").onclick = () => loadAdminMessages(true);
function updateTrashSelectionUI() {
  const count = selectedTrashMessages.size,
    items = [...$("trashMessages").querySelectorAll("[data-trash-key]")];
  $("selectAllTrash").disabled = !items.length;
  $("selectAllTrash").textContent =
    items.length && items.every((el) => selectedTrashMessages.has(el.dataset.trashKey))
      ? "모두 선택 해제"
      : "모두 선택";
  $("restoreSelectedTrash").classList.toggle("hidden", !count);
  $("permanentlyDeleteTrash").classList.toggle("hidden", !count);
  $("cancelTrashSelection").classList.toggle("hidden", !trashSelectionMode);
  $("restoreSelectedTrash").textContent = `선택한 메시지 복구 (${count})`;
  $("permanentlyDeleteTrash").textContent = `선택한 메시지 영구 삭제 (${count})`;
  items.forEach((el) => el.classList.toggle("admin-message-selected", selectedTrashMessages.has(el.dataset.trashKey)));
}
function toggleTrashSelection(key, item) {
  if (selectedTrashMessages.has(key)) selectedTrashMessages.delete(key);
  else selectedTrashMessages.add(key);
  trashSelectionMode = true;
  updateTrashSelectionUI();
}
let trashCategoryOpen = false;
function setTrashCategory(category) {
  const content = $("trashCategoryContent");
  if (trashCategoryOpen && trashCategory === category) {
    trashCategoryOpen = false;
    content.classList.add("hidden");
    $("trashUserTab").setAttribute("aria-pressed", "false");
    $("trashAdminTab").setAttribute("aria-pressed", "false");
    $("trashUserTab").classList.remove("active");
    $("trashAdminTab").classList.remove("active");
    selectedTrashMessages.clear();
    trashSelectionMode = false;
    updateTrashSelectionUI();
    return;
  }
  trashCategory = category;
  trashCategoryOpen = true;
  content.classList.remove("hidden");
  selectedTrashMessages.clear();
  trashSelectionMode = false;
  $("trashUserTab").setAttribute("aria-pressed", String(category === "user"));
  $("trashAdminTab").setAttribute("aria-pressed", String(category === "admin"));
  $("trashUserTab").classList.toggle("active", category === "user");
  $("trashAdminTab").classList.toggle("active", category === "admin");
  loadTrashMessages();
}
$("trashUserTab").onclick = () => setTrashCategory("user");
$("trashAdminTab").onclick = () => setTrashCategory("admin");
async function loadTrashMessages() {
  if (!isAdmin) return;
  selectedTrashMessages.clear();
  trashSelectionMode = false;
  const box = $("trashMessages");
  box.replaceChildren();
  box.classList.add("is-placeholder");
  box.textContent = "";
  try {
    const roomsSnap = await get(ref(db, "rooms")),
      arr = [];
    roomsSnap.forEach((roomSnap) => {
      const roomId = roomSnap.key,
        info = roomSnap.child("info").val() || {},
        roomName = String(info.name || "이름 없는 방");
      roomSnap.child("messages").forEach((ch) => {
        const val = ch.val();
        if (
          val &&
          val.deleted === true &&
          val.kind !== "room-meta" &&
          (trashCategory === "admin" ? val.deletedByRole === "admin" : val.deletedByRole !== "admin")
        ) {
          arr.push({ roomId, roomName, key: ch.key, val });
        }
      });
    });
    arr.sort((a, b) => (Number(b.val.deletedAt) || 0) - (Number(a.val.deletedAt) || 0));
    if (!arr.length) {
      box.replaceChildren();
      box.classList.add("is-placeholder");
      box.textContent = "삭제된 메시지가 없습니다.";
      updateTrashSelectionUI();
      return;
    }
    box.classList.remove("is-placeholder");
    box.replaceChildren();
    arr.forEach(({ roomId, roomName, key, val }) => {
      const composite = roomId + "|" + key,
        item = document.createElement("div");
      item.className = "admin-item";
      item.dataset.trashKey = composite;
      item.dataset.roomId = roomId;
      item.dataset.messageKey = key;
      const content = document.createElement("div");
      content.className = "admin-message-content";
      const head = document.createElement("strong");
      head.textContent =
        "【" +
        roomName +
        "】 " +
        String(val.nickname || "익명") +
        " · " +
        (trashCategory === "admin" ? "관리자에 의해 삭제된 메시지" : "삭제된 메시지");
      content.append(head);
      const text = document.createElement("div");
      text.className = "trash-message-text";
      text.textContent = String(val.deletedText || val.text || val.attachmentName || "[내용 없음]");
      content.append(text);
      const time = document.createElement("div");
      time.className = "small";
      const deletedAt = Number(val.deletedAt) || 0;
      time.textContent = "삭제일: " + (deletedAt ? new Date(deletedAt).toLocaleString("ko-KR") : "날짜 정보 없음");
      content.append(time);
      getMessageAttachments(val).forEach((a) => {
        const att = document.createElement("div");
        att.className = "small";
        att.textContent = "첨부 파일: " + String(a.attachmentName) + " · " + formatSize(Number(a.attachmentSize) || 0);
        content.append(att);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "secondary";
        toggle.textContent = "첨부파일 보기 / 다운로드";
        const media = document.createElement("div");
        media.className = "attachment-content";
        media.hidden = true;
        toggle.onclick = () => {
          if (media.hidden) {
            media.hidden = false;
            openAttachment(
              a.attachmentId,
              a.attachmentName,
              a.attachmentType || "application/octet-stream",
              a.attachmentSize || 0,
              media,
            );
          } else {
            media.hidden = true;
            media.replaceChildren();
          }
        };
        content.append(toggle, media);
      });
      item.append(content);
      // 보관함 항목은 본문·닉네임·삭제일을 눌러도 선택되도록 한다.
      // 첨부파일 보기/다운로드 등 실제 조작 요소를 누른 경우에는 선택하지 않는다.
      const isTrashSelectable = (e) => {
        const target = e.target instanceof Element ? e.target : null;
        return !!target && !target.closest("button,a,input,select,textarea,.attachment-content");
      };
      item.addEventListener("click", (e) => {
        if (trashLongPressTriggered) {
          trashLongPressTriggered = false;
          return;
        }
        if (isTrashSelectable(e)) toggleTrashSelection(composite, item);
      });
      let trashPointerMove = null;
      const clear = () => {
        clearTimeout(trashLongPressTimer);
        trashLongPressTimer = null;
        if (trashPointerMove) {
          item.removeEventListener("pointermove", trashPointerMove);
          trashPointerMove = null;
        }
      };
      item.addEventListener("pointerdown", (e) => {
        if (!isTrashSelectable(e) || e.button !== 0) return;
        trashLongPressTriggered = false;
        clear();
        const startX = e.clientX,
          startY = e.clientY;
        trashLongPressTimer = setTimeout(() => {
          trashLongPressTriggered = true;
          toggleTrashSelection(composite, item);
        }, 520);
        trashPointerMove = (ev) => {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 12) clear();
        };
        item.addEventListener("pointermove", trashPointerMove, { passive: true });
      });
      item.addEventListener("pointerup", clear);
      item.addEventListener("pointerleave", clear);
      item.addEventListener("pointercancel", clear);
      item.addEventListener("contextmenu", (e) => {
        if (isTrashSelectable(e)) {
          e.preventDefault();
          if (!selectedTrashMessages.has(composite)) toggleTrashSelection(composite, item);
        }
      });
      box.append(item);
    });
    updateTrashSelectionUI();
  } catch (e) {
    box.classList.add("is-placeholder");
    box.textContent = "삭제된 메시지를 불러오지 못했습니다.";
    status("보관함 조회 실패: " + e.message + " · Firebase에서 관리자 전체 rooms 읽기 권한을 확인하세요.");
  }
}
$("loadTrash").onclick = loadTrashMessages;
$("selectAllTrash").onclick = () => {
  const keys = [...$("trashMessages").querySelectorAll("[data-trash-key]")].map((el) => el.dataset.trashKey);
  if (!keys.length) return;
  const all = keys.every((k) => selectedTrashMessages.has(k));
  selectedTrashMessages = new Set(all ? [] : keys);
  trashSelectionMode = !all;
  updateTrashSelectionUI();
};
$("cancelTrashSelection").onclick = () => {
  selectedTrashMessages.clear();
  trashSelectionMode = false;
  updateTrashSelectionUI();
};
function splitTrashComposite(composite) {
  const i = composite.indexOf("|");
  return { roomId: composite.slice(0, i), messageKey: composite.slice(i + 1) };
}
$("restoreSelectedTrash").onclick = async () => {
  if (!isAdmin || !selectedTrashMessages.size) return;
  const keys = [...selectedTrashMessages];
  try {
    let n = 0;
    for (const composite of keys) {
      const { roomId, messageKey } = splitTrashComposite(composite),
        r = ref(db, "rooms/" + roomId + "/messages/" + messageKey),
        snap = await get(r),
        v = snap.val(),
        t = Number(v?.deletedAt) || 0;
      if (v?.deleted === true && t && Date.now() - t <= 30 * 86400000) {
        await update(r, { deleted: false, deletedAt: null, deletedBy: null, deletedByRole: null });
        n++;
      }
    }
    selectedTrashMessages.clear();
    trashSelectionMode = false;
    await loadTrashMessages();
    status(n + "개 메시지를 복구했습니다.");
  } catch (e) {
    status("복구 실패: " + e.message);
  }
};
$("permanentlyDeleteTrash").onclick = async () => {
  if (!isAdmin || !selectedTrashMessages.size) return;
  const keys = [...selectedTrashMessages];
  if (!(await linkConfirm("선택한 " + keys.length + "개 메시지를 영구 삭제할까요? 복구할 수 없습니다.", "영구 삭제")))
    return;
  try {
    const updates = {};
    for (const composite of keys) {
      const { roomId, messageKey } = splitTrashComposite(composite),
        snap = await get(ref(db, "rooms/" + roomId + "/messages/" + messageKey)),
        v = snap.val();
      if (v?.deleted !== true) continue;
      updates["rooms/" + roomId + "/messages/" + messageKey] = null;
      getMessageAttachments(v).forEach((a) => (updates["attachments/" + a.attachmentId] = null));
    }
    if (Object.keys(updates).length) await update(ref(db), updates);
    selectedTrashMessages.clear();
    trashSelectionMode = false;
    await loadTrashMessages();
    status(keys.length + "개 메시지를 영구 삭제했습니다.");
  } catch (e) {
    status("영구 삭제 실패: " + e.message + " · Firebase 규칙의 메시지/첨부 삭제 권한을 확인하세요.");
  }
};
$("purgeExpiredTrash").onclick = async () => {
  if (!isAdmin || !(await linkConfirm("모든 방에서 삭제 후 30일이 지난 메시지를 영구 정리할까요?", "정리"))) return;
  try {
    const rooms = await get(ref(db, "rooms")),
      updates = {},
      cutoff = Date.now() - 30 * 86400000;
    let n = 0;
    rooms.forEach((roomSnap) => {
      roomSnap.child("messages").forEach((ch) => {
        const v = ch.val();
        if (v?.deleted === true && (Number(v.deletedAt) || 0) > 0 && Number(v.deletedAt) <= cutoff) {
          updates["rooms/" + roomSnap.key + "/messages/" + ch.key] = null;
          getMessageAttachments(v).forEach((a) => (updates["attachments/" + a.attachmentId] = null));
          n++;
        }
      });
    });
    if (Object.keys(updates).length) await update(ref(db), updates);
    await loadTrashMessages();
    status(n + "개의 30일 지난 메시지를 정리했습니다.");
  } catch (e) {
    status(
      "정리 실패: " + e.message + " · Firebase 규칙에서 모든 방의 메시지와 첨부 데이터 읽기/삭제 권한을 확인하세요.",
    );
  }
};
async function loadAdminUsers() {
  if (!isAdmin) return;
  const c = $("adminRoomSelect").value;
  if (!c) {
    status("참여자를 조회할 채팅방을 먼저 선택하세요.");
    return;
  }
  const box = $("adminUsers");
  box.classList.remove("hidden");
  $("loadAdminUsers").setAttribute("aria-expanded", "true");
  box.replaceChildren();
  box.classList.add("is-placeholder");
  status("참여자 목록을 불러오는 중…");
  try {
    const [memberSnap, messageSnap] = await Promise.all([
      get(ref(db, "rooms/" + c + "/members")),
      get(ref(db, "rooms/" + c + "/messages")),
    ]);
    // UID별 닉네임 이력을 모으고, 가장 최근 메시지의 닉네임을 대표 이름으로 사용합니다.
    const users = new Map();
    if (memberSnap.exists())
      Object.entries(memberSnap.val() || {}).forEach(([uid, active]) => {
        if (active) users.set(uid, { nicknames: new Map(), latestNickname: "익명", latestTime: -1, latestKey: "" });
      });
    messageSnap.forEach((ch) => {
      const d = ch.val();
      if (!d?.uid) return;
      if (!users.has(d.uid))
        users.set(d.uid, { nicknames: new Map(), latestNickname: "익명", latestTime: -1, latestKey: "" });
      const user = users.get(d.uid),
        nick = String(d.nickname || "익명").trim() || "익명",
        time = Number(d.timestamp) || 0,
        key = String(ch.key || "");
      if (!user.nicknames.has(nick)) user.nicknames.set(nick, { nickname: nick, time, key });
      else {
        const prior = user.nicknames.get(nick);
        if (time > prior.time || (time === prior.time && key > prior.key))
          user.nicknames.set(nick, { nickname: nick, time, key });
      }
      if (time > user.latestTime || (time === user.latestTime && key > user.latestKey)) {
        user.latestTime = time;
        user.latestKey = key;
        user.latestNickname = nick;
      }
    });
    if (!users.size) {
      box.textContent = "조회된 참여자가 없습니다.";
      status("참여자가 없습니다.");
      return;
    }
    box.classList.remove("is-placeholder");
    box.replaceChildren();
    for (const [uid, user] of users) {
      const nick = user.latestNickname || "익명";
      const nickHistory = [...user.nicknames.values()]
        .sort((a, b) => b.time - a.time || b.key.localeCompare(a.key))
        .map((x) => x.nickname);
      const item = document.createElement("div");
      item.className = "admin-item uid-card";
      const label = document.createElement("span");
      label.className = "uid-nickname";
      label.textContent = nick;
      if (nickHistory.length > 1) {
        const nickToggle = document.createElement("button");
        nickToggle.type = "button";
        nickToggle.className = "uid-nickname-toggle secondary";
        nickToggle.textContent = "+" + (nickHistory.length - 1);
        nickToggle.title = "이 UID의 다른 닉네임 모두 보기";
        nickToggle.setAttribute("aria-expanded", "false");
        const nickList = document.createElement("div");
        nickList.className = "uid-nickname-history";
        nickList.hidden = true;
        nickList.textContent = nickHistory.join(" · ");
        nickToggle.onclick = () => {
          const expanded = nickToggle.getAttribute("aria-expanded") !== "true";
          nickToggle.setAttribute("aria-expanded", String(expanded));
          nickToggle.textContent = expanded ? "접기" : "+" + (nickHistory.length - 1);
          nickList.hidden = !expanded;
          item.classList.toggle("nicknames-expanded", expanded);
        };
        label.append(document.createTextNode(" "), nickToggle);
        item.append(label);
        item.append(nickList);
      } else item.append(label);
      const uidButton = document.createElement("button");
      uidButton.type = "button";
      uidButton.className = "uid-toggle secondary";
      uidButton.textContent = uid.slice(0, 10) + "…";
      uidButton.title = "눌러서 전체 UID 보기";
      uidButton.setAttribute("aria-expanded", "false");
      uidButton.onclick = () => {
        const expanded = uidButton.getAttribute("aria-expanded") !== "true";
        uidButton.setAttribute("aria-expanded", String(expanded));
        uidButton.textContent = expanded ? uid : uid.slice(0, 10) + "…";
        uidButton.classList.toggle("uid-expanded", expanded);
        item.classList.toggle("uid-expanded", expanded);
      };
      const blockedBtn = document.createElement("button");
      blockedBtn.type = "button";
      blockedBtn.className = "secondary uid-block";
      blockedBtn.textContent = "상태 확인 중…";
      blockedBtn.disabled = true;
      const blockedRef = ref(db, "rooms/" + c + "/blocked/" + uid);
      try {
        const blockedSnap = await get(blockedRef);
        const blocked = blockedSnap.val() === true;
        blockedBtn.textContent = blocked ? "차단 해제" : "차단";
        blockedBtn.disabled = false;
        item.dataset.blocked = blocked ? "true" : "false";
      } catch (err) {
        blockedBtn.textContent = "상태 조회 실패";
        status("차단 상태 조회 실패: " + err.message);
      }
      blockedBtn.onclick = async () => {
        if (!isAdmin) return;
        blockedBtn.disabled = true;
        try {
          const result = await runTransaction(blockedRef, (current) => (current === true ? null : true));
          const nowBlocked = result.snapshot.val() === true;
          blockedBtn.textContent = nowBlocked ? "차단 해제" : "차단";
          item.dataset.blocked = nowBlocked ? "true" : "false";
          status(nowBlocked ? nick + " 사용자를 차단했습니다." : nick + " 사용자의 차단을 해제했습니다.");
        } catch (err) {
          status("차단/해제 실패: " + (err?.code ? err.code + " · " : "") + err.message);
        } finally {
          blockedBtn.disabled = false;
        }
      };
      item.append(uidButton, blockedBtn);
      box.append(item);
    }
    status("참여자 UID " + users.size + "명을 불러왔습니다.");
  } catch (e) {
    box.classList.add("is-placeholder");
    box.textContent = "참여자 목록을 불러오지 못했습니다.";
    status(
      "참여자 조회 실패: " +
        (e?.code ? e.code + " · " : "") +
        e.message +
        " · members/messages 읽기 권한을 확인하세요.",
    );
  }
}
$("loadAdminUsers").onclick = () => {
  const box = $("adminUsers");
  if (!box.classList.contains("hidden")) {
    box.classList.add("hidden");
    $("loadAdminUsers").setAttribute("aria-expanded", "false");
    return;
  }
  loadAdminUsers();
};
$("refreshAdminUsers").onclick = () => loadAdminUsers();
$("changeAdminPassword").onclick = () => {
  if (!isAdmin) return;
  $("adminPasswordPanel").classList.toggle("hidden");
};
$("cancelAdminPassword").onclick = () => {
  $("adminPasswordPanel").classList.add("hidden");
  $("adminNewPassword").value = "";
  $("adminConfirmPassword").value = "";
};
async function setAdminPassword(nextPassword) {
  if (!isAdmin || !auth.currentUser) return;
  try {
    await updatePassword(auth.currentUser, nextPassword);
    $("adminNewPassword").value = "";
    $("adminConfirmPassword").value = "";
    $("adminPasswordPanel").classList.add("hidden");
    status("관리자 비밀번호를 변경했습니다.");
  } catch (e) {
    status("비밀번호 변경 실패: 다시 관리자 로그인한 뒤 시도하세요. " + e.message);
  }
}
$("saveAdminPassword").onclick = async () => {
  const pw = $("adminNewPassword").value,
    confirmPw = $("adminConfirmPassword").value;
  if (pw.length < 6) {
    status("비밀번호는 6자 이상이어야 합니다.");
    return;
  }
  if (pw !== confirmPw) {
    status("비밀번호 확인이 일치하지 않습니다.");
    return;
  }
  await setAdminPassword(pw);
};
// ===================== 추가 기능: 사진 미리보기 · 입력 중 · 읽음 · 알림 · 이전 기록 =====================
const isPermissionError = (e) =>
  String(e?.code || "").includes("PERMISSION_DENIED") || /permission/i.test(String(e?.message || ""));
const currentNickname = () => $("nickname").value.trim().slice(0, 24) || (isAdmin ? "관리자" : "익명");
// 사진 미리보기: 긴 변 1280px JPEG. 원본은 그대로 저장되므로 '이미지 저장'은 원본 화질이다.
async function makeImagePreview(file) {
  const type = String(file.type || "").toLowerCase(),
    heicLike = /\.(heic|heif|avif)$/i.test(file.name || "");
  if (!type.startsWith("image/") && !heicLike) return null;
  if (/gif|svg/.test(type)) return null; // 움직이는 GIF·SVG는 원본 그대로 표시
  const browserFriendly = /^image\/(png|jpeg|webp)$/.test(type);
  if (browserFriendly && file.size <= 350 * 1024) return null; // 이미 충분히 가벼운 사진
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, 1280 / Math.max(w, h)),
      cw = Math.max(1, Math.round(w * scale)),
      ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob || (browserFriendly && blob.size >= file.size)) return null;
    const b64 = toBase64(await blob.arrayBuffer());
    return b64.length <= 1400000 ? b64 : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ----- 입력 중 표시 -----
const typingState = { list: {}, active: false, lastSent: 0, disconnectArmedFor: "", ticker: 0 };
const typingIndicator = document.createElement("div");
typingIndicator.id = "typingIndicator";
typingIndicator.hidden = true;
typingIndicator.setAttribute("aria-live", "polite");
$("form").append(typingIndicator);
function typingRefFor(roomId) {
  return ref(db, "rooms/" + roomId + "/typing/" + auth.currentUser.uid);
}
function sendTyping() {
  if (!joined || !room || !auth.currentUser) return;
  const now = Date.now();
  if (typingState.active && now - typingState.lastSent < 3000) return;
  typingState.active = true;
  typingState.lastSent = now;
  const r = typingRefFor(room);
  set(r, { at: serverTimestamp(), nickname: currentNickname() }).catch(() => {});
  if (typingState.disconnectArmedFor !== room) {
    typingState.disconnectArmedFor = room;
    onDisconnect(r)
      .remove()
      .catch(() => {});
  }
}
function stopTyping() {
  if (!typingState.active) return;
  typingState.active = false;
  typingState.lastSent = 0;
  if (room && auth.currentUser) remove(typingRefFor(room)).catch(() => {});
}
function renderTyping() {
  const now = Date.now() + serverClockOffset,
    me = auth.currentUser?.uid;
  const names = Object.entries(typingState.list || {})
    .filter(([uid, v]) => uid !== me && v && typeof v.at === "number" && now - v.at < 6000 && v.at - now < 5000)
    .map(([, v]) => String(v.nickname || "익명").slice(0, 24));
  const text = !names.length
    ? ""
    : names.length === 1
      ? names[0] + "님이 입력 중…"
      : names[0] + "님 외 " + (names.length - 1) + "명이 입력 중…";
  if (typingIndicator.textContent !== text) typingIndicator.textContent = text;
  typingIndicator.hidden = !text;
  if (text && !typingState.ticker) typingState.ticker = setInterval(renderTyping, 1000);
  if (!text && typingState.ticker) {
    clearInterval(typingState.ticker);
    typingState.ticker = 0;
  }
}
$("message").addEventListener("input", () => {
  if ($("message").value.trim()) sendTyping();
  else stopTyping();
});
$("message").addEventListener("blur", () => stopTyping());

// ----- 읽음 표시 -----
let readWriteTimer = 0,
  lastReadWritten = "";
function scheduleMarkRead() {
  if (readWriteTimer) return;
  readWriteTimer = setTimeout(() => {
    readWriteTimer = 0;
    markReadNow();
  }, 700);
}
function markReadNow() {
  if (!joined || !room || !auth.currentUser || document.visibilityState !== "visible") return;
  const chat = $("chat");
  if (chat.style.display === "none" || !chat.clientHeight) return;
  const last = lastMessageRow(chat),
    key = last?.dataset.messageKey;
  if (!key || key <= lastReadWritten) return;
  // 가장 최근 메시지가 채팅창 안에 보일 때만 읽음으로 기록한다.
  if (last.getBoundingClientRect().top > chat.getBoundingClientRect().bottom - 4) return;
  const targetRoom = room;
  lastReadWritten = key;
  set(ref(db, "rooms/" + targetRoom + "/reads/" + auth.currentUser.uid), {
    key,
    at: serverTimestamp(),
    nickname: currentNickname(),
  }).catch(() => {
    if (room === targetRoom) lastReadWritten = "";
  });
}

// ----- 알림 (앱/탭이 열려 있지만 다른 화면을 보고 있을 때) -----
const baseDocumentTitle = document.title;
let unreadWhileAway = 0;
const pageIsWatched = () => document.visibilityState === "visible" && document.hasFocus();
function updateAwayTitle() {
  document.title = unreadWhileAway ? "(" + unreadWhileAway + ") " + baseDocumentTitle : baseDocumentTitle;
}
function askNotificationPermissionOnce() {
  try {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    if (localStorage.getItem("link-notify-asked") === "1") return;
    localStorage.setItem("link-notify-asked", "1");
    const p = Notification.requestPermission();
    if (p && p.catch) p.catch(() => {});
  } catch {}
}
["joinRoom", "createRoom", "adminEnterRoom"].forEach((id) =>
  $(id).addEventListener("click", askNotificationPermissionOnce),
);
$("form").addEventListener("submit", askNotificationPermissionOnce);
const DBG = /[?&]dbg=1/.test(location.search);
let dbgBox = null;
const dbgLines = [];
function dbgLog(t) {
  if (!DBG) return;
  dbgLines.push(new Date().toLocaleTimeString() + " " + t);
  if (dbgLines.length > 8) dbgLines.shift();
  if (!dbgBox) {
    dbgBox = document.createElement("pre");
    dbgBox.style.cssText =
      "position:fixed;left:6px;right:6px;bottom:6px;z-index:99999;margin:0;padding:8px;background:rgba(0,0,0,.85);color:#9f9;font:11px/1.4 monospace;white-space:pre-wrap;border-radius:8px;max-height:40vh;overflow:auto;pointer-events:none";
    document.body.appendChild(dbgBox);
  }
  dbgBox.textContent = dbgLines.join("\n");
}
async function dbgStatus() {
  if (!DBG) return;
  let sw = "없음";
  try {
    const r = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
    sw = r ? (r.active ? "active" : r.installing ? "installing" : r.waiting ? "waiting" : "등록됨") : "등록 안 됨";
  } catch (e) {
    sw = "오류 " + e;
  }
  dbgLog(
    "권한=" +
      ("Notification" in window ? Notification.permission : "미지원") +
      " / https=" +
      location.protocol +
      " / SW=" +
      sw +
      " / 보는중=" +
      pageIsWatched(),
  );
}
async function showMessageNotification(d) {
  try {
    if (!("Notification" in window)) {
      dbgLog("실패: Notification 미지원");
      return;
    }
    if (Notification.permission !== "granted") {
      dbgLog("실패: 권한=" + Notification.permission);
      return;
    }
    const files = getMessageAttachments(d);
    const body =
      String(d.text || "")
        .trim()
        .slice(0, 120) ||
      (files.length
        ? String(files[0].attachmentType || "").startsWith("image/")
          ? "사진을 보냈습니다."
          : "파일을 보냈습니다."
        : "새 메시지");
    const title = String(d.nickname || "익명").slice(0, 24) + " · " + (roomTitle || "LINK");
    const options = {
      body,
      tag: "link-" + room,
      renotify: true,
      icon: "icon-192.png?v=1.06",
      badge: "icon-192.png?v=1.06",
      data: { url: location.href },
    };
    let done = false;
    try {
      const reg = navigator.serviceWorker
        ? await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 1500))])
        : null;
      if (reg) {
        await reg.showNotification(title, options);
        done = true;
        dbgLog("알림 표시함(SW)");
      }
    } catch (e) {
      dbgLog("SW 알림 오류: " + (e?.message || e));
    }
    if (!done) {
      const n = new Notification(title, options);
      n.onclick = () => {
        window.focus();
        n.close();
      };
      dbgLog("알림 표시함(직접)");
    }
  } catch (e) {
    dbgLog("알림 오류: " + (e?.message || e));
  }
}
function handleIncomingMessage(d) {
  if (!d || typeof d !== "object" || d.deleted || d.kind === "room-meta") {
    dbgLog("무시: 일반 메시지 아님");
    return;
  }
  if (d.uid === auth.currentUser?.uid) {
    dbgLog("무시: 내가 보낸 메시지(같은 브라우저의 다른 탭 포함)");
    return;
  }
  if (pageIsWatched()) {
    dbgLog("무시: 이 화면을 보는 중(포커스 있음)");
    return;
  }
  unreadWhileAway++;
  updateAwayTitle();
  showMessageNotification(d);
}
if (DBG) {
  setTimeout(dbgStatus, 1500);
  setInterval(dbgStatus, 5000);
}
const onPageWatched = () => {
  if (!pageIsWatched()) return;
  if (unreadWhileAway) {
    unreadWhileAway = 0;
    updateAwayTitle();
  }
  scheduleMarkRead();
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") stopTyping();
  onPageWatched();
});
window.addEventListener("focus", onPageWatched);
if ("serviceWorker" in navigator && location.protocol === "https:")
  navigator.serviceWorker.register("./sw.js").catch(() => {});

// ----- 이전 메시지 100개씩 불러오기 -----
const olderState = { loading: false, done: false, timer: 0 };
const MAX_LOADED_MESSAGES = 10000;
function waitForChatIdle() {
  return new Promise((resolve) => {
    const check = () => {
      if (!chatTouching && performance.now() - lastChatScrollAt > 140) resolve();
      else setTimeout(check, 80);
    };
    check();
  });
}
async function loadOlderMessages() {
  if (!joined || !room || olderState.loading || olderState.done) return;
  const chat = $("chat");
  if (chat.style.display === "none") return;
  const oldestKey = firstMessageKey();
  if (!oldestKey) return;
  if (renderedMessages.size >= MAX_LOADED_MESSAGES) {
    olderState.done = true;
    return;
  }
  const targetRoom = room;
  olderState.loading = true;
  try {
    const snap = await get(
      query(ref(db, "rooms/" + targetRoom + "/messages"), orderByKey(), endAt(oldestKey), limitToLast(101)),
    );
    if (room !== targetRoom || !joined) return;
    const arr = [];
    snap.forEach((ch) => {
      if (ch.key !== oldestKey && !renderedMessages.has(ch.key)) {
        arr.push({ key: ch.key, val: ch.val() });
      }
    });
    if (arr.length < 100) olderState.done = true;
    if (!arr.length) return;
    // 손가락을 대고 있거나 관성 스크롤 중에는 끼워 넣지 않고, 멈춘 뒤 한 번에 넣는다.
    await waitForChatIdle();
    if (room !== targetRoom || !joined || firstMessageKey() !== oldestKey) return;
    const prevHeight = chat.scrollHeight,
      prevTop = chat.scrollTop,
      oldFirst = chat.firstElementChild;
    prependCtx = { anchor: chat.firstChild, lastDay: null };
    let lastDay = null;
    try {
      arr.forEach(({ key, val }) => {
        try {
          render(val, key);
        } catch {}
      });
    } finally {
      lastDay = prependCtx.lastDay;
      prependCtx = null;
    }
    // 이어 붙인 마지막 날짜와 기존 첫 구분선 날짜가 같으면 중복 구분선을 지운다.
    if (oldFirst?.classList?.contains("day-divider") && oldFirst.dataset.day === lastDay) oldFirst.remove();
    chat.scrollTop = prevTop + (chat.scrollHeight - prevHeight);
  } catch (e) {
    status("이전 메시지 불러오기 실패: " + (e?.message || String(e)));
  } finally {
    olderState.loading = false;
  }
}
function maybeLoadOlderSoon() {
  if (olderState.done || olderState.loading || !joined) return;
  clearTimeout(olderState.timer);
  if ($("chat").scrollTop > 240) return;
  olderState.timer = setTimeout(() => {
    if (!chatTouching && $("chat").scrollTop <= 240) loadOlderMessages();
  }, 180);
}
$("chat").addEventListener(
  "scroll",
  () => {
    lastChatScrollAt = performance.now();
    maybeLoadOlderSoon();
    scheduleMarkRead();
  },
  { passive: true },
);
$("chat").addEventListener("touchend", () => setTimeout(maybeLoadOlderSoon, 0), { passive: true });

// ----- 방 전환 시 초기화 / 방별 감시 -----
function resetRoomExtras() {
  olderState.loading = false;
  olderState.done = false;
  clearTimeout(olderState.timer);
  readState.list = [];
  lastReadWritten = "";
  clearTimeout(readWriteTimer);
  readWriteTimer = 0;
  typingState.list = {};
  typingState.disconnectArmedFor = "";
  renderTyping();
  prependCtx = null;
}
function watchRoomExtras(roomId) {
  const stopReads = onValue(
    ref(db, "rooms/" + roomId + "/reads"),
    (s) => {
      if (room !== roomId) return;
      readState.list = Object.entries(s.val() || {}).map(([uid, v]) => ({ uid, key: v?.key, nickname: v?.nickname }));
      refreshReadReceipts();
    },
    () => {},
  );
  const stopTypingWatch = onValue(
    ref(db, "rooms/" + roomId + "/typing"),
    (s) => {
      if (room !== roomId) return;
      typingState.list = s.val() || {};
      renderTyping();
    },
    () => {},
  );
  return () => {
    stopReads();
    stopTypingWatch();
    typingState.list = {};
    renderTyping();
  };
}
// 관리자 대시보드의 각 카테고리를 접고 펼치는 트리형 메뉴로 구성
function initAdminCategories() {
  const panel = $("adminPanel");
  [...panel.children]
    .filter((el) => el.classList.contains("admin-section"))
    .forEach((section) => {
      if (section.dataset.categoryReady === "1") return;
      const heading = section.querySelector(":scope > h3");
      if (!heading) return;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "admin-category-toggle";
      toggle.textContent = heading.textContent.trim();
      toggle.setAttribute("aria-expanded", "false");
      const content = document.createElement("div");
      content.className = "admin-category-content hidden";
      let node = heading.nextSibling;
      heading.remove();
      while (node) {
        const next = node.nextSibling;
        content.append(node);
        node = next;
      }
      const headingWrap = document.createElement("h3");
      headingWrap.className = "admin-category-heading";
      headingWrap.append(toggle);
      section.prepend(headingWrap);
      section.append(content);
      section.dataset.categoryReady = "1";
      const toggleCategory = () => {
        const expanded = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(expanded));
        content.classList.toggle("hidden", !expanded);
        toggle.classList.toggle("expanded", expanded);
        headingWrap.classList.toggle("expanded", expanded);
      };
      headingWrap.addEventListener("click", toggleCategory);
      headingWrap.addEventListener("keydown", (e) => {
        if (e.target === headingWrap && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          toggleCategory();
        }
      });
      headingWrap.setAttribute("tabindex", "0");
      headingWrap.setAttribute("role", "button");
    });
}
initAdminCategories();
try {
  await authReady();
  const savedState = getUserState();
  if (savedState) {
    $("nickname").value = String(savedState.nickname || "").slice(0, 24);
    $("message").value = String(savedState.message || "").slice(0, 5000);
    resizeComposer();
    if (savedState.roomCode) {
      $("roomName").value = String(savedState.roomTitle || "").slice(0, 48);
      $("roomPassword").value = "";
    }
  }
  try {
    const lastRoom = savedState?.roomCode ? { code: savedState.roomCode, title: savedState.roomTitle } : null;
    if (lastRoom?.code) {
      const blockedSnap = await get(ref(db, "rooms/" + lastRoom.code + "/blocked/" + auth.currentUser.uid));
      if (blockedSnap.val() === true) showBlockedScreen(String(lastRoom.title || lastRoom.code));
      else await attachRoom(lastRoom.code, String(lastRoom.title || lastRoom.code));
    }
  } catch (e) {
    status("이전 방 복원 실패: " + e.message + " · 방 정보/멤버 규칙을 확인하세요.");
  }
  clearTimeout(window.linkFirebaseWatchdog);
  if (!joined) status("Firebase 연결 완료. 방 이름과 비밀번호로 만들거나 입장하세요.");
  await adminCheck();
  updateJoinButton();
} catch (e) {
  clearTimeout(window.linkFirebaseWatchdog);
  status("Firebase 로그인 실패: " + e.message + " · Authentication에서 익명 로그인을 켰는지 확인하세요.");
}
// 방 및 채팅창 위치 복원은 유지하고 웹페이지 바깥 스크롤만 맨 위로 고정합니다.
const keepPageAtTop = () => {
  if (window.__linkUserMovedPage) return;
  const pageScroller = document.scrollingElement || document.documentElement;
  if (pageScroller) pageScroller.scrollTop = 0;
  window.scrollTo(0, 0);
};
requestAnimationFrame(() => requestAnimationFrame(keepPageAtTop));
window.addEventListener(
  "pageshow",
  () => {
    requestAnimationFrame(() => requestAnimationFrame(keepPageAtTop));
  },
  { once: true },
);
setTimeout(keepPageAtTop, 900);

{
  // 터치 키보드로 입력 중일 때 말풍선 여백 길게 누르기·버튼 터치가 입력 포커스(키보드)를 빼앗지 않게 막는다.
  // non-passive 터치 리스너는 스크롤을 지연시키므로 입력창에 포커스가 있는 동안에만 등록한다.
  const input = $("message");
  const onTouchStart = (e) => {
    guardBtn = null;
    if (e.touches.length !== 1 || !typingNow()) return;
    const t = e.changedTouches[0],
      el = document.elementFromPoint(t.clientX, t.clientY) || e.target;
    const btn = el.closest?.(".message-actions button");
    if (btn) {
      e.preventDefault();
      guardBtn = { btn, x: t.clientX, y: t.clientY };
      guardTouchAt = Date.now();
      return;
    }
    const g = el.closest?.(".msg-row")?.__linkTouchGesture;
    if (g && g.box.contains(el)) {
      const pt = { target: el, clientX: t.clientX, clientY: t.clientY };
      if (!g.isInteractive(pt) && !g.isTextPoint(pt)) {
        e.preventDefault();
        guardTouchAt = Date.now();
      }
    }
  };
  const onTouchEnd = (e) => {
    const gb = guardBtn;
    guardBtn = null;
    if (!gb) return;
    const t = e.changedTouches[0];
    if (gb.btn.isConnected && Math.hypot(t.clientX - gb.x, t.clientY - gb.y) < 14) {
      e.preventDefault();
      gb.btn.click();
    }
  };
  const arm = () => {
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: false });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: false });
  };
  const disarm = () => {
    document.removeEventListener("touchstart", onTouchStart, { capture: true });
    document.removeEventListener("touchend", onTouchEnd, { capture: true });
    guardBtn = null;
  };
  document.addEventListener(
    "mousedown",
    (e) => {
      if (document.activeElement === input && e.target.closest?.(".message-actions button")) e.preventDefault();
    },
    true,
  );
  input.addEventListener("focus", arm);
  input.addEventListener("blur", () => {
    disarm();
    if (joined && Date.now() - guardTouchAt < 800) {
      try {
        input.focus({ preventScroll: true });
      } catch {}
    }
  });
  if (document.activeElement === input) arm();
  input.addEventListener("focus", () => fitComposerSoon(true));
  window.visualViewport?.addEventListener("resize", () => {
    syncKeyboardPad();
    if (document.activeElement === input) fitComposerSoon(false);
  });
}

{
  // 브라우저 자동완성으로 방 이름·비밀번호가 채워졌을 때도 입장 버튼이 켜지도록 보정
  const sync = () => {
    if ($("roomName").value.trim() && $("roomPassword").value && !joined) {
      roomCredentialsDirty = true;
      updateJoinButton();
    }
  };
  ["roomName", "roomPassword"].forEach((id) =>
    ["change", "blur", "keyup", "paste"].forEach((ev) => $(id).addEventListener(ev, () => setTimeout(sync, 0))),
  );
  [300, 1200, 3000].forEach((t) => setTimeout(sync, t));
  window.addEventListener("pageshow", sync);
}
{
  // 처음 방문했을 때 한 번만 보이는 안내창
  let seen = false;
  try {
    seen = localStorage.getItem("link-intro-seen") === "1";
  } catch (_) {}
  if (!seen) {
    const ov = document.createElement("div");
    ov.className = "intro-overlay";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "처음 방문 안내");
    ov.innerHTML =
      '<div class="intro-card"><div class="intro-icon">i</div><h3>처음 오셨네요!</h3><p>화면 위쪽의 <b>회색 글씨 설명란</b>에 사용 방법이 정리되어 있어요.<br>첨부, 메시지 답장·수정·삭제 방법을 먼저 확인해 주세요.<br>오른쪽 위의 <b>달/별 버튼</b>으로 밝은 화면과 어두운 화면을 바꿀 수 있어요.</p><button type="button" class="intro-ok">확인했어요</button></div>';
    document.body.appendChild(ov);
    ov.querySelector(".intro-ok").onclick = () => {
      try {
        localStorage.setItem("link-intro-seen", "1");
      } catch (_) {}
      ov.remove();
      const box = document.querySelector(".info-lines");
      if (box) {
        box.scrollIntoView({ block: "center", behavior: "smooth" });
        box.classList.add("intro-flash");
        setTimeout(() => box.classList.remove("intro-flash"), 3100);
      }
    };
  }
}
