import React, { useMemo, useRef, useState, useEffect} from "react";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import * as bootstrap from "bootstrap";



function pad2(n) {
  return String(n).padStart(2, "0");
}

function toISODate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatAUDate(d) {
  if (!d) return "";
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function weekdayLabel(date) {
  return date.toLocaleDateString("en-AU", { weekday: "short" });
}

function longDateLabelAU(date) {
  return date.toLocaleDateString("en-AU", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function parseISODate(value) {
  if (!value) return null;
  const [y, m, d] = value.split("-").map((x) => parseInt(x, 10));
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function isWeekend(date, weekendDaysSet) {
  const day = date.getDay();
  return weekendDaysSet.has(day);
}

function getIslamicYear(date) {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat("en-TN-u-ca-islamic", { year: "numeric" }).format(date);
  } catch (e) {
    return null;
  }
}

/*
Assumption:
User enters Ramadan Day 1 as the first fasting day (Gregorian daytime date).
Night k begins at Maghrib on: startDate + (k - 2) days
Last 10 nights: nights 21..30
*/
function buildPlanFromStartDate(startDate) {
  const nights = [];
  for (let nightNum = 21; nightNum <= 30; nightNum++) {
    const maghribDate = addDays(startDate, nightNum - 2);
    const followingDay = addDays(maghribDate, 1);
    nights.push({ nightNum, maghribDate, followingDay, isOdd: nightNum % 2 === 1 });
  }

  const eidIf29 = addDays(startDate, 29);
  const eidIf30 = addDays(startDate, 30);

  const itikafStart = nights[0].maghribDate;
  const itikafEndIf29 = addDays(eidIf29, -1);
  const itikafEndIf30 = addDays(eidIf30, -1);

  return { startDate, nights, eidIf29, eidIf30, itikafStart, itikafEndIf29, itikafEndIf30 };
}

function calcLeaveDays(nights, weekendDaysSet, leaveCountsOn = "following") {
  const leaveDates = nights.map((n) => (leaveCountsOn === "maghribDate" ? n.maghribDate : n.followingDay));
  const uniqueISO = new Set(leaveDates.map((d) => toISODate(d)));
  const uniqueDates = Array.from(uniqueISO).map(parseISODate).filter(Boolean);

  let required = 0;
  for (const d of uniqueDates) {
    if (!isWeekend(d, weekendDaysSet)) required += 1;
  }

  uniqueDates.sort((a, b) => a.getTime() - b.getTime());
  return { required, uniqueDates };
}

async function downloadPDF(printableEl, filenameBase = "my-last-10-nights") {
  if (!printableEl) return;

  const clone = printableEl.cloneNode(true);
  clone.querySelectorAll("[data-no-print='true'], .noPrint").forEach((el) => el.remove());

  const wrapper = document.createElement("div");
  wrapper.className = "pdf-mode";
  wrapper.style.background = "#fff";
  wrapper.style.padding = "18px";
  wrapper.style.boxSizing = "border-box";

  // Landscape A4 is wider, so give the capture a bit more width
  wrapper.style.width = "1120px";
  wrapper.appendChild(clone);

  const mount = document.createElement("div");
  mount.style.position = "fixed";
  mount.style.left = "-10000px";
  mount.style.top = "0";
  mount.style.zIndex = "-1";
  mount.appendChild(wrapper);
  document.body.appendChild(mount);

  try {
    const pdf = new jsPDF({ orientation: "l", unit: "pt", format: "a4", compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 18;
    const targetW = pageW - margin * 2;

    const page1 = wrapper.querySelector("#pdf-page-1");
    const month = wrapper.querySelector("#pdf-month");

    async function renderNodeToPage(node, addNewPage) {
      if (!node) return;

      if (addNewPage) {
        pdf.addPage();
      }

      const canvas = await html2canvas(node, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        windowWidth: wrapper.scrollWidth,
        foreignObjectRendering: false,
        removeContainer: true,
        onclone: (doc) => {
          const style = doc.createElement("style");
          style.textContent = `
            * { box-sizing: border-box; }
            h1,h2,h3,p,.text-muted { letter-spacing: normal !important; word-spacing: normal !important; }
            .badge { white-space: nowrap; }
            td, th { word-break: break-word; }
          `;
          doc.head.appendChild(style);
        },
      });

      const imgData = canvas.toDataURL("image/png");
      const imgH = (canvas.height * targetW) / canvas.width;

      if (imgH <= (pageH - margin * 2)) {
        pdf.addImage(imgData, "PNG", margin, margin, targetW, imgH);
      } else {
        // slice tall sections (month view might be tall)
        let y = 0;
        const pageContentHpx = Math.floor((canvas.width * (pageH - margin * 2)) / targetW);

        while (y < canvas.height) {
          const sliceH = Math.min(pageContentHpx, canvas.height - y);

          const slice = document.createElement("canvas");
          slice.width = canvas.width;
          slice.height = sliceH;

          const ctx = slice.getContext("2d");
          ctx.drawImage(canvas, 0, y, canvas.width, sliceH, 0, 0, canvas.width, sliceH);

          const sliceData = slice.toDataURL("image/png");
          const sliceHpt = (sliceH * targetW) / canvas.width;

          pdf.addImage(sliceData, "PNG", margin, margin, targetW, sliceHpt);

          y += sliceH;
          if (y < canvas.height) {
            pdf.addPage();
          }
        }
      }
    }

    // Page 1: Leave + Last 10 Nights (fits on one landscape page if compact)
    await renderNodeToPage(page1, false);

    // Page 2+: Month view
    await renderNodeToPage(month, true);

    // Open in new tab
    const blobUrl = pdf.output("bloburl");
    window.open(blobUrl, "_blank", "noopener,noreferrer");
  } finally {
    document.body.removeChild(mount);
  }
}

function CalendarTable({ plan, weekendDaysSet, compact = false }) {
  const itikafStartISO = toISODate(plan.itikafStart);

  if (compact) {
    const left = plan.nights.slice(0, 5);
    const right = plan.nights.slice(5, 10);

    function flagsForNight(n) {
      const maghribISO = toISODate(n.maghribDate);
      const flags = [];
      if (n.isOdd) flags.push({ label: "Odd", cls: "text-bg-warning" });
      if (maghribISO === itikafStartISO) flags.push({ label: "I'tikaf", cls: "text-bg-light border text-dark" });
      return flags;
    }

    function NightRow({ n }) {
      const flags = flagsForNight(n);
      return (
        <div className="l10-row">
          <div className="l10-night">{n.nightNum}</div>

          <div className="l10-dates">
            <div className="l10-dateBlock">
              <div className="l10-dateLabel">Starts Maghrib</div>
              <div className="l10-dateMain">{formatAUDate(n.maghribDate)}</div>
            </div>

            <div className="l10-dateBlock evanesco">
              <div className="l10-dateLabel">Following</div>
              <div className="l10-dateMain">{formatAUDate(n.followingDay)}</div>
              <div className="l10-dateSub">{isWeekend(n.followingDay, weekendDaysSet) ? "WE" : "WD"}</div>
            </div>
          </div>

          <div className="l10-flags">
            {flags.length ? (
              flags.map((f) => (
                <span key={f.label} className={`badge rounded-pill ${f.cls}`}>
                  {f.label}
                </span>
              ))
            ) : (
              <span className="l10-placeholder"></span>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="card shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
            <h3 className="h5 mb-0">Last 10 Nights</h3>
            <span className="badge text-bg-light border">Compact</span>
          </div>

          <p className="text-muted mb-3 l10-desc">
            Note: Night begins at Maghrib on the listed date. The following day is the day after that night begins.
          </p>

          <div className="l10-grid">
          {plan.nights.map((n) => (
            <NightRow key={n.nightNum} n={n} />
          ))}
        </div>
        </div>
      </div>
    );
  }

  // Existing full table version stays here unchanged
  return (
    <div className="card shadow-sm mb-4">
      <div className="card-body">
        {/* ... your existing table markup ... */}
      </div>
    </div>
  );
}

/* Month grid helpers */
function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function sameMonth(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}
function monthTitle(d) {
  return d.toLocaleDateString("en-AU", { month: "long", year: "numeric" });
}

function buildDateMapForPlan(plan) {
  const oddMaghribISO = new Set();
  const allNightMaghribISO = new Set();
  for (const n of plan.nights) {
    const iso = toISODate(n.maghribDate);
    allNightMaghribISO.add(iso);
    if (n.isOdd) oddMaghribISO.add(iso);
  }

  const itikafStartISO = toISODate(plan.itikafStart);
  const eid29ISO = toISODate(plan.eidIf29);
  const eid30ISO = toISODate(plan.eidIf30);

  const ramadanDayByISO = new Map();
  for (let d = 1; d <= 30; d++) {
    const dayDate = addDays(plan.startDate, d - 1);
    ramadanDayByISO.set(toISODate(dayDate), d);
  }

  return { oddMaghribISO, allNightMaghribISO, itikafStartISO, eid29ISO, eid30ISO, ramadanDayByISO };
}

function MonthGrid({ plan }) {
  const rangeStart = plan.startDate;                 // Ramadan Day 1
  const rangeEnd = addDays(plan.startDate, 29);      // Ramadan Day 30

  const maps = useMemo(() => buildDateMapForPlan(plan), [plan]);

  const weekLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  // Start grid on Sunday of the week containing rangeStart
  const startDow = rangeStart.getDay();
  const gridStart = addDays(rangeStart, -startDow);

  // End grid on Saturday of the week containing rangeEnd
  const endDow = rangeEnd.getDay();
  const gridEnd = addDays(rangeEnd, 6 - endDow);

  // Number of cells (multiple of 7)
  const totalDays = Math.round((gridEnd.getTime() - gridStart.getTime()) / (24 * 3600 * 1000)) + 1;

  const cells = [];
  for (let i = 0; i < totalDays; i++) {
    const date = addDays(gridStart, i);
    const iso = toISODate(date);
    const monthKey = `${date.getFullYear()}-${date.getMonth()}`;

    // first month is the month of rangeStart (Ramadan Day 1)
    const firstMonthKey = `${rangeStart.getFullYear()}-${rangeStart.getMonth()}`;
    const isSecondMonth = monthKey !== firstMonthKey;

    const inRange = date.getTime() >= rangeStart.getTime() && date.getTime() <= rangeEnd.getTime();
    const afterRange = date.getTime() > rangeEnd.getTime(); // grey out after Ramadan finishes
    const ramadanDay = inRange ? (maps.ramadanDayByISO.get(iso) || null) : null;

    const showOdd = inRange && maps.oddMaghribISO.has(iso);
    const ramadanDayNum = maps.ramadanDayByISO.get(iso) || null;

    const inItikafWindow = inRange && ramadanDayNum >= 21 && ramadanDayNum <= 30;
    const itikafStarts = inRange && ramadanDayNum === 21;
    const showItikaf = inItikafWindow;
    const isEid29 = iso === maps.eid29ISO;
    const isEid30 = iso === maps.eid30ISO;
    const showEid = isEid29 || isEid30;

    // Grey out dates before Day 1 and after Day 30 (but still show them in the grid)
    const outsideRamadan = !inRange;
    const dim = outsideRamadan || afterRange;

    cells.push(
      <div key={iso}
      className={`m10n-day ${dim ? "m10n-outside" : "m10n-inrange"} ${isSecondMonth ? "m10n-month2" : "m10n-month1"}`}
      >
        <div className="m10n-dayTop">
          <div className="m10n-greg">{date.getDate()}</div>
          <div className="m10n-badges">
            {showOdd && <span className="badge rounded-pill text-bg-warning">Odd</span>}
            {showItikaf && (
              <span className={`badge rounded-pill text-bg-light border text-dark ${itikafStarts ? "m10n-itikafStart" : ""}`}>
                  {itikafStarts ? "I'tikaf starts" : "I'tikaf"}
              </span>
            )}
            {showEid && (
              <span className="badge rounded-pill text-bg-success">{isEid29 ? "Eid (29)" : "Eid (30)"}</span>
            )}
          </div>
        </div>

        <div className="m10n-dayBody">
          <div className="mt-1 small">
           {ramadanDay ? (
            <div className="m10n-ramadan">
              <span className="m10n-ramadanLong">Ramadan day</span>
              <span className="m10n-ramadanShort"></span>{" "}
              <span className="m10n-ramadanNum">{ramadanDay}</span>
            </div>
            ) : (
            <div className="text-muted">&nbsp;</div>
            )}

            {inRange && maps.allNightMaghribISO.has(iso) ? (
              <div className="text-muted"></div>
            ) : (
              <div className="text-muted">&nbsp;</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const title = `${monthTitle(rangeStart)} - ${monthTitle(rangeEnd)}`;

  return (
    <div className="card shadow-sm mb-4 border-0">
      <div className="card-body">
        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
          <h3 className="h5 mb-0">Printable month view</h3>
          <span className="badge text-bg-light border">Month grid</span>
        </div>
        <p className="text-muted mb-2 mobile-users-text"> Mobile users: This month view isn't ideal for mobile devices, please download the pdf below or rotate your device.</p>

        <div className="d-flex align-items-end justify-content-between flex-wrap gap-2 mb-2">
          <h3 className="h6 mb-0">{title}</h3>
          <div className="d-flex flex-wrap gap-2">
            <span className="badge rounded-pill text-bg-warning">Odd</span>
            <span className="badge rounded-pill text-bg-light border text-dark">I'tikaf</span>
            <span className="badge rounded-pill text-bg-success">Eid</span>
          </div>
        </div>

        <div className="m10n-shell">
          <div className="m10n-week">
            {weekLabels.map((w) => (
              <div key={w} className="text-muted small fw-semibold">
                {w}
              </div>
            ))}
          </div>
          <div className="m10n-grid">{cells}</div>
        </div>
      </div>
    </div>
  );
}

export default function MyLast10Nights() {
  const [method, setMethod] = useState("fixed");
  const [fixedStart, setFixedStart] = useState("");
  const [localStartA, setLocalStartA] = useState("");
  const [localStartB, setLocalStartB] = useState("");

  const [leaveCountsOn, setLeaveCountsOn] = useState("maghribDate");

  // Weekend preset (2-day max):
  // "sat_sun" => Sat + Sun (6,0)
  // "fri_sat" => Fri + Sat (5,6)
  const [weekendPreset, setWeekendPreset] = useState("sat_sun");
// Custom excluded weekdays (0=Sun .. 6=Sat)
const [customExcludedDays, setCustomExcludedDays] = useState(() => new Set([0, 6]));
const weekdayDefs = [
  { id: 0, short: "Sun", label: "Sunday" },
  { id: 1, short: "Mon", label: "Monday" },
  { id: 2, short: "Tue", label: "Tuesday" },
  { id: 3, short: "Wed", label: "Wednesday" },
  { id: 4, short: "Thu", label: "Thursday" },
  { id: 5, short: "Fri", label: "Friday" },
  { id: 6, short: "Sat", label: "Saturday" },
];

function toggleExcludedDay(dayId) {
  setCustomExcludedDays((prev) => {
    const next = new Set(prev);
    if (next.has(dayId)) {
      next.delete(dayId);
    } else {
      next.add(dayId);
    }
    return next;
  });
}
  const [goals, setGoals] = useState(() => Array.from({ length: 10 }, () => ""));
  const [submitted, setSubmitted] = useState(false);

  // Printable-only content ref (PDF captures this only)
  const printableRef = useRef(null);

  const weekendDaysSet = useMemo(() => {
  if (weekendPreset === "sat_sun") {
    return new Set([6, 0]);
  }
  if (weekendPreset === "fri_sat") {
    return new Set([5, 6]);
  }
  // custom
  return new Set(customExcludedDays);
}, [weekendPreset, customExcludedDays]);

  const dynamicTitle = useMemo(() => {
    let startDate = null;

    if (method === "fixed") {
      startDate = parseISODate(fixedStart);
    } else {
      startDate = parseISODate(localStartA) || parseISODate(localStartB);
    }

    const dateForYear = startDate || new Date();
    const islamicYear = getIslamicYear(dateForYear);
    const gregorianYear = dateForYear.getFullYear();

    if (!islamicYear) return ` - Ramadan / ${gregorianYear}`;
    return ` - Ramadan ${islamicYear} AH / ${gregorianYear}`;
  }, [method, fixedStart, localStartA, localStartB]);

  const plans = useMemo(() => {
    if (!submitted) return null;

    if (method === "fixed") {
      const start = parseISODate(fixedStart);
      if (!start) return null;
      const plan = buildPlanFromStartDate(start);
      const leave = calcLeaveDays(plan.nights, weekendDaysSet, leaveCountsOn);
      return { scenarios: [{ title: "Leave Days", plan, leave }] };
    }

    const startA = parseISODate(localStartA);
    const startB = parseISODate(localStartB);

    const scenarios = [];
    if (startA) {
      const planA = buildPlanFromStartDate(startA);
      const leaveA = calcLeaveDays(planA.nights, weekendDaysSet, leaveCountsOn);
      scenarios.push({ title: "Local calendar option A", plan: planA, leave: leaveA });
    }
    if (startB) {
      const planB = buildPlanFromStartDate(startB);
      const leaveB = calcLeaveDays(planB.nights, weekendDaysSet, leaveCountsOn);
      scenarios.push({ title: "Local calendar option B", plan: planB, leave: leaveB });
    }
    if (!scenarios.length) return null;
    return { scenarios };
  }, [submitted, method, fixedStart, localStartA, localStartB, weekendDaysSet, leaveCountsOn]);

  const hasAnyGoal = useMemo(() => goals.some((g) => g.trim().length > 0), [goals]);

  function onGoalChange(i, value) {
    setGoals((prev) => {
      const next = [...prev];
      next[i] = value;
      return next;
    });
  }

  function handleGenerate(e) {
    e.preventDefault();
    setSubmitted(true);
    setTimeout(() => {
      if (printableRef.current) {
        printableRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 50);
  }

  function handleReset() {
    setSubmitted(false);
  }

  async function handleDownloadPDF() {
    if (!printableRef.current) return;
    await downloadPDF(printableRef.current, "my-last-10-nights");
  }

  const canSubmit =
    method === "fixed"
      ? Boolean(parseISODate(fixedStart))
      : Boolean(parseISODate(localStartA) || parseISODate(localStartB));

 function openNativeDatePicker(e) {
  const el = e?.currentTarget;
  if (!el) return;

  if (typeof el.showPicker === "function") {
    try {
      el.showPicker();
      return;
    } catch (err) {
      // blocked, fall through
    }
  }
  el.focus();
}

useEffect(() => { 
  const tooltipTriggerList = document.querySelectorAll('[data-bs-toggle="tooltip"]'); 
    tooltipTriggerList.forEach(el => { 
      new bootstrap.Tooltip(el); 
    }); 
  }, []);

  return (
    <div className="container py-3 py-lg-4">
      <div className="sectionHero shadow-sm mb-4">
        <div className="heroInner">
          <div className="d-flex align-items-start justify-content-between flex-wrap gap-3">
            <div>
              <h2 className="mb-1">My Last 10 Nights{dynamicTitle}</h2>
              <p className="lead mb-0">Plan your last 10 nights of Ramadan.</p>
            </div>

            <div className="d-flex gap-2 flex-wrap">
              <span className="badge badgeSoft">Plan Last 10 nights</span>
              <span className="badge badgeOddSoft">Odd nights highlighted</span>
              <span className="badge badgeSoft">Leave Calculated</span>
            </div>
          </div>

          <hr className="heroDivider my-4" />

          <div className="card heroCard border-0 shadow-sm">
            <div className="card-body p-3 p-lg-4">
              <form onSubmit={handleGenerate}>
                <div className="row g-3">
                  <div className="col-12 col-lg-6">
                    <div className="form-group">
                      <label className="form-label fw-semibold">Moon sighting method</label>
                      <select className="form-select" value={method} onChange={(e) => setMethod(e.target.value)}>
                        <option value="fixed">Fixed start date</option>
                        <option value="local">Local moon sighting (two possible start dates)</option>
                      </select>
                    </div>
                  </div>

                  <div className="col-12 col-lg-6">
                    <div className="form-group">
                     <label className="form-label fw-semibold">
                        When would you like your leave to commence?
                        <span
                          className="ms-2 text-muted"
                          data-bs-toggle="tooltip"
                          title="Calculates leave starting from either the morning after the 21st night or from the day of the 21st to prepare for i'tikaf."
                          style={{ cursor: "help" }}
                        >
                          ⓘ
                        </span>
                      </label>
                      <select className="form-select" value={leaveCountsOn} onChange={(e) => setLeaveCountsOn(e.target.value)}>
                        <option value="maghribDate">Start leave from the day of the 21st night</option>
                        <option value="following">Start leave on the following day after the 21st night</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="mt-2">
                  {method === "fixed" ? (
                    <div className="row g-3">
                      <div className="col-12 col-lg-6">
                        <div className="form-group">
                          <label className="form-label fw-semibold">Ramadan Day 1 (Gregorian date)</label>
                          <input
                            type="date"
                            className="form-control"
                            value={fixedStart}
                            onChange={(e) => setFixedStart(e.target.value)}
                            onPointerDown={openNativeDatePicker}
                            onClick={openNativeDatePicker}
                          />
                          <div className="form-text">Enter the date of the first day of Ramadan.</div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="row g-3">
                      <div className="col-12 col-lg-6">
                        <div className="form-group">
                          <label className="form-label fw-semibold">Ramadan Day 1 option A</label>
                          <input
                            type="date"
                            className="form-control"
                            value={localStartA}
                            onChange={(e) => setLocalStartA(e.target.value)}
                            onPointerDown={openNativeDatePicker}
                            onClick={openNativeDatePicker}
                          />
                        </div>
                      </div>

                      <div className="col-12 col-lg-6">
                        <div className="form-group">
                          <label className="form-label fw-semibold">Ramadan Day 1 option B</label>
                          <input
                            type="date"
                            className="form-control"
                            value={localStartB}
                            onChange={(e) => setLocalStartB(e.target.value)}
                            onPointerDown={openNativeDatePicker}
                            onClick={openNativeDatePicker}
                          />
                        </div>
                      </div>

                      <div className="col-12">
                        <div className="form-text">
                          This is the day you will start fasting, Local moon sighting can result in two possible Ramadan start dates (29 vs 30 day month).
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-3 p-3 bg-light border rounded-3">
                  <div className="row align-items-center g-2">
                    <div className="col-12 col-lg-6">
                      <div className="fw-semibold">Weekend / Days off</div>
                      <div className="text-muted small col-sm-6">Used for leave calculation (days that don't require leave).</div>
                    </div>

                    <div className="col-12 col-lg-6">
                      <div className="form-group mb-0">
                        <select
                          className="form-select"
                          value={weekendPreset}
                          onChange={(e) => setWeekendPreset(e.target.value)}
                        >
                          <option value="sat_sun">Saturday / Sunday</option>
                          <option value="fri_sat">Friday / Saturday</option>
                          <option value="custom">Custom - choose the excluded days</option>
                        </select>
                        <div className="form-text">Choose the weekend that matches your location.</div>
                        {weekendPreset === "custom" && (
                          <div className="mt-2">
                            <div className="text-muted small mb-2">
                              <hr/> 
                              Select the weekdays to exclude from leave calculations (if you work part-time etc).
                            </div>

                            <div className="d-flex flex-wrap gap-2">
                              {weekdayDefs.map((d) => {
                                const checked = customExcludedDays.has(d.id);
                                return (
                                  <label key={d.id} className="btn btn-sm btn-outline-secondary">
                                    <input
                                      type="checkbox"
                                      className="form-check-input me-2"
                                      checked={checked}
                                      onChange={() => toggleExcludedDay(d.id)}
                                    />
                                    {d.short}
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <hr className="my-4" />

                <div className="d-flex align-items-end justify-content-between flex-wrap gap-2">
                  <div>
                    <h3 className="h5 mb-1">Ramadan goals (optional)</h3>
                    <div className="text-muted small">Only included in export if you enter at least one goal.</div>
                  </div>
                  <span className="badge text-bg-light border">Up to 10</span>
                </div>

                <div className="row g-3 mt-1">
                  {goals.map((g, i) => (
                    <div className="col-12 col-md-6" key={i}>
                      <div className="form-group">
                        <label className="form-label fw-semibold">Goal {i + 1}</label>
                        <input
                          type="text"
                          className="form-control"
                          value={g}
                          onChange={(e) => onGoalChange(i, e.target.value)}
                          placeholder="Example: Qur'an, charity, tahajjud, etc."
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="d-flex gap-2 flex-wrap mt-3">
                  <button className="btn btn-warning fw-bold" type="submit" disabled={!canSubmit}>
                    Generate calendar
                  </button>
                  <button className="btn btn-outline-secondary fw-bold" type="button" onClick={handleReset}>
                    Reset
                  </button>
                </div>

                {!canSubmit && (
                  <div className="alert alert-warning mt-3 mb-0">
                    Please enter the required date(s) to generate your calendar.
                  </div>
                )}
              </form>
            </div>
          </div>

          <div className="mt-3 text-center">
            <p className="text-center text-white fw-bold mb-2">
              Have a suggestion or want to report a bug? Please{" "}
              <a className="link-light" href="mailto:shak@shaksphere.au">email us</a>.
            </p>

            <a
              href="https://shaksphere.au"
              target="_blank"
              rel="noopener noreferrer"
              className="d-inline-flex align-items-center justify-content-center"
              aria-label="Visit shaksphere.au"
            >
              <img
                src="https://shaksphere.au/wp-content/uploads/2024/05/Designer__8_-removebg-preview-1.png.webp"
                alt="Shaksphere logo"
                width="90"
                height="90"
                loading="lazy"
                decoding="async"
                style={{ filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.25))" }}
              />
            </a>
          </div>
        </div>
      </div>

      {submitted && (
  <>
    {/* Printable area only */}
    <div ref={printableRef}>
      {plans ? (
        <>
          {plans.scenarios.map((s, idx) => (
            <div key={idx}>
              {/* Page 1 content (Landscape PDF): Leave + Last 10 Nights */}
              <div id="pdf-page-1">
                <div className="card shadow-sm mb-4">
                  <div className="card-body">
                    <div className="d-flex align-items-start justify-content-between flex-wrap gap-2">
                      <div>
                        <h2 className="h4 mb-1">{s.title}</h2>
                        <div className="text-muted">
                          Ramadan Day 1: <b>{longDateLabelAU(s.plan.startDate)}</b>{" "}
                          <span className="text-muted">({formatAUDate(s.plan.startDate)})</span>
                        </div>
                      </div>
                      <span className="badge text-bg-light border">Leave</span>
                    </div>

                    <hr className="my-4" />

                    <div className="row g-3 align-items-stretch">
                      <div className="col-12 col-lg-4">
                        <div className="p-3 rounded-3 border h-100">
                          <div className="text-muted small">Leave days needed</div>
                          <div className="display-6 mb-0">{s.leave.required}*</div>
                          <i className="text-muted extra-small mb-2 mt-2">* You may want to take an extra day of leave on the first night of i'tikaf to prepare</i>
                        </div>
                      </div>

                      <div className="col-12 col-lg-8">
                        <div className="p-3 rounded-3 border h-100">
                          <div className="text-muted small mb-2">Dates counted (excluding weekends)</div>
                          <div className="d-flex flex-wrap gap-2">
                            {s.leave.uniqueDates.map((d) => {
                              const weekend = isWeekend(d, weekendDaysSet);
                              return (
                                <span
                                  key={toISODate(d)}
                                  className={`badge rounded-pill ${
                                    weekend ? "text-bg-light border text-dark" : "text-bg-warning"
                                  }`}
                                >
                                  {weekdayLabel(d)} {formatAUDate(d)}
                                  {weekend ? " (weekend)" : ""}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <CalendarTable plan={s.plan} weekendDaysSet={weekendDaysSet} compact />
              </div>

              {/* Page 2+ content (Landscape PDF): Month view */}
              <div id="pdf-month">
                <MonthGrid plan={s.plan} />
              </div>
            </div>
          ))}

          {/* Goals included only if at least one has content */}
          {hasAnyGoal && (
            <div className="card shadow-sm mb-4">
              <div className="card-body">
                <div className="d-flex align-items-start justify-content-between flex-wrap gap-2">
                  <div>
                    <h3 className="h5 mb-1">Your goals</h3>
                    <div className="text-muted small">Included in your export because you entered goals.</div>
                  </div>
                  <span className="badge text-bg-light border">Export</span>
                </div>

                <hr className="my-3" />

                <ol className="mb-0">
                  {goals
                    .map((g) => g.trim())
                    .filter(Boolean)
                    .map((g, i) => (
                      <li key={`${i}-${g}`}>{g}</li>
                    ))}
                </ol>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="card shadow-sm mb-4">
          <div className="card-body">
            <h3 className="h5">Could not generate</h3>
            <p className="mb-0">Please check the date inputs and try again.</p>
          </div>
        </div>
      )}
    </div>

    {/* Not part of printableRef, so it will not appear in the PDF */}
    {plans && (
      <div className="text-center my-4 noPrint" data-no-print="true">
        <button className="btn btn-warning fw-bold px-4" type="button" onClick={handleDownloadPDF}>
          Download PDF
        </button>
      </div>
    )}
  </>
)}
    </div>
  );
}