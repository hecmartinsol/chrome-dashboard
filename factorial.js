/* ==========================================================================
   Factorial (fichaje) con la sesión del navegador: usa el mismo GraphQL que
   app.factorialhr.com y las cookies de la sesión abierta. No hay clave ni
   token: si no hay sesión, hay que entrar en Factorial.
   API interna, no documentada: puede cambiar sin aviso.
   ========================================================================== */

class FactorialError extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code; // "no_session" | "http" | "network" | "graphql" | "mutation"
  }
}

const Factorial = (() => {
  const API = "https://api.factorialhr.com/graphql";
  const APP = "https://app.factorialhr.com/attendance/clock-in";

  const ERR = `fragment ErrorDetails on MutationError {
  ... on SimpleError { message type code __typename }
  ... on StructuredError { field messages __typename }
  __typename
}`;

  const SHIFT = `fragment Shift on AttendanceShift {
  id automaticClockIn automaticClockOut clockIn clockInWithSeconds clockOut crossesMidnight
  date minutes referenceDate workable locationType __typename
}`;

  const Q_DAY = `query ClockInWidget($date: ISO8601Date!, $employeeId: Int!) {
  attendance {
    employee(id: $employeeId) {
      id
      attendanceEstimatedTimes(endOn: $date, startOn: $date) { id contractMinutes date minutes __typename }
      attendanceShiftsConnection(endOn: $date, startOn: $date) { nodes { ...Shift __typename } __typename }
      openShift { id clockIn clockOut date referenceDate workable timeSettingsBreakConfiguration { id name paid __typename } __typename }
      __typename
    }
    __typename
  }
}
${SHIFT}`;

  const M_IN = `mutation ClockIn($now: ISO8601DateTime!, $source: AttendanceEnumsShiftSourceEnum) {
  attendanceMutations {
    clockInAttendanceShift(now: $now, source: $source) {
      errors { ...ErrorDetails __typename }
      shift { id clockIn __typename }
      __typename
    }
    __typename
  }
}
${ERR}`;

  const M_OUT = `mutation ClockOut($now: ISO8601DateTime!, $source: AttendanceEnumsShiftSourceEnum) {
  attendanceMutations {
    clockOutAttendanceShift(now: $now, source: $source) {
      errors { ...ErrorDetails __typename }
      shift { id clockOut __typename }
      __typename
    }
    __typename
  }
}
${ERR}`;

  const M_BREAK_START = `mutation BreakStart($now: ISO8601DateTime!, $source: AttendanceEnumsShiftSourceEnum) {
  attendanceMutations {
    breakStartAttendanceShift(now: $now, source: $source, systemCreated: false) {
      errors { ...ErrorDetails __typename }
      shift { id __typename }
      __typename
    }
    __typename
  }
}
${ERR}`;

  const M_BREAK_END = `mutation BreakEnd($now: ISO8601DateTime!, $source: AttendanceEnumsShiftSourceEnum) {
  attendanceMutations {
    breakEndAttendanceShift(now: $now, source: $source, systemCreated: false) {
      errors { ...ErrorDetails __typename }
      shift { id __typename }
      __typename
    }
    __typename
  }
}
${ERR}`;

  async function gql(op, query, variables) {
    let res;
    try {
      res = await fetch(`${API}?${op}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ operationName: op, variables, query })
      });
    } catch (_) { throw new FactorialError("network"); }
    if (res.status === 401 || res.status === 403) throw new FactorialError("no_session");
    const j = await res.json().catch(() => null);
    if (!res.ok && !j) throw new FactorialError("http", `HTTP ${res.status}`);
    if (j?.errors?.length) {
      const msg = j.errors.map((e) => e.message).join("; ");
      if (/unauthor|not logged|authenticat|sign in/i.test(msg)) throw new FactorialError("no_session", msg);
      throw new FactorialError("graphql", msg);
    }
    return j?.data;
  }

  /** "2026-11-19T07:28:17+01:00" en hora local. */
  function isoLocal(d = new Date()) {
    const p = (n) => String(Math.abs(n)).padStart(2, "0");
    const off = -d.getTimezoneOffset();
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? "+" : "-"}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
  }
  const ymdLocal = (d = new Date()) => isoLocal(d).slice(0, 10);

  /**
   * clockIn puede venir como "07:28", "07:28:17" o ISO ("2026-11-19T07:28:17Z").
   * Factorial da la hora de pared aunque la marque como UTC: se toma tal cual
   * (fecha y hora del texto) en hora local, ignorando la zona.
   */
  function toDate(v, day) {
    if (!v) return null;
    const m = String(v).match(/^(?:(\d{4}-\d{2}-\d{2})[T ])?(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const d = new Date(`${m[1] || day}T00:00:00`);
    d.setHours(+m[2], +m[3], +(m[4] || 0), 0);
    return isNaN(d) ? null : d;
  }

  async function day(employeeId, date = ymdLocal()) {
    const data = await gql("ClockInWidget", Q_DAY, { employeeId: Number(employeeId), date });
    const emp = data?.attendance?.employee;
    if (!emp) throw new FactorialError("graphql", "Empleado no encontrado: revisa el ID.");
    const shifts = (emp.attendanceShiftsConnection?.nodes || []).map((s) => {
      const start = toDate(s.clockInWithSeconds || s.clockIn, s.date || date);
      let end = toDate(s.clockOut, s.date || date);
      if (end && start && end < start) end = new Date(end.getTime() + 864e5); // cruza medianoche
      return { id: s.id, start, end, minutes: s.minutes, workable: s.workable !== false };
    }).filter((s) => s.start).sort((a, b) => a.start - b.start);
    const open = emp.openShift && !emp.openShift.clockOut
      ? { id: emp.openShift.id, start: toDate(emp.openShift.clockIn, emp.openShift.date || date), workable: emp.openShift.workable !== false, breakName: emp.openShift.timeSettingsBreakConfiguration?.name || "" }
      : null;
    const est = emp.attendanceEstimatedTimes?.[0];
    return { date, shifts, open, contractMinutes: est?.contractMinutes ?? null, fetchedAt: Date.now() };
  }

  async function mutate(op, query) {
    const data = await gql(op, query, { now: isoLocal(), source: "desktop" });
    const r = data?.attendanceMutations && Object.values(data.attendanceMutations).find((v) => v && typeof v === "object");
    const errs = r?.errors || [];
    if (errs.length) throw new FactorialError("mutation", errs.map((e) => e.message || (e.messages || []).join(", ")).join("; "));
    return r?.shift || null;
  }

  return {
    APP, isoLocal, ymdLocal, day,
    clockIn: () => mutate("ClockIn", M_IN),
    clockOut: () => mutate("ClockOut", M_OUT),
    breakStart: () => mutate("BreakStart", M_BREAK_START),
    breakEnd: () => mutate("BreakEnd", M_BREAK_END)
  };
})();

self.Factorial = Factorial;
self.FactorialError = FactorialError;
