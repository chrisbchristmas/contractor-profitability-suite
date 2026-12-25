import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";

// First-party, cookie-free page-view counter (no IP stored, session id lives in sessionStorage only).
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|curl|python/i;

export default function PageViewTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    try {
      const h = window.location.hostname;
      if (h === "localhost" || h === "127.0.0.1" || BOT.test(navigator.userAgent)) return;
      let sid = sessionStorage.getItem("cps_sid");
      const isNew = !sid;
      if (!sid) {
        sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        sessionStorage.setItem("cps_sid", sid);
      }
      const q = new URLSearchParams(window.location.search);
      let refHost = null;
      try { refHost = document.referrer ? new URL(document.referrer).hostname : null; } catch { /* ignore */ }
      if (refHost === h) refHost = null;
      supabase.from("page_view").insert({
        path: pathname.slice(0, 200),
        referrer_host: refHost,
        utm_source: q.get("utm_source"),
        utm_medium: q.get("utm_medium"),
        utm_campaign: q.get("utm_campaign"),
        session_id: sid,
        is_new_session: isNew,
        screen_w: window.innerWidth,
      }).then(() => {}, () => {});
    } catch { /* analytics must never break the app */ }
  }, [pathname]);
  return null;
}
