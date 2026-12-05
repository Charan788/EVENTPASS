(function () {
  "use strict";

  window.EventPass = window.EventPass || {};

  const config = window.EventPass.SupabaseConfig || {};
  const configured = Boolean(
    config.url && config.publishableKey && window.supabase,
  );
  const client = configured
    ? window.supabase.createClient(config.url, config.publishableKey)
    : null;
  let currentUser = null;

  function requireClient() {
    if (!client)
      throw new Error(
        "Supabase is not configured. Check the connection settings.",
      );
    return client;
  }

  function requireUser() {
    if (!currentUser) throw new Error("Sign in to continue.");
    return currentUser;
  }

  function throwIfError(result) {
    if (result.error) throw result.error;
    return result.data;
  }

  function mapEvent(row) {
    return {
      eventId: row.event_id,
      ownerId: row.owner_id,
      name: row.name,
      date: row.date,
      venue: row.venue,
      capacity: Number(row.capacity),
      issuedCount: Number(row.issued_count || 0),
      checkedInCount: Number(row.checked_in_count || 0),
      createdAt: row.created_at,
    };
  }

  function mapPass(row) {
    return {
      passId: row.pass_id,
      eventId: row.event_id,
      attendeeId: row.attendee_id,
      attendeeName: row.attendee_name,
      contact: row.contact,
      code: row.code,
      signature: row.signature,
      status: row.status,
      issuedAt: row.issued_at,
      usedAt: row.used_at,
    };
  }

  function mapScan(row) {
    return {
      scanId: row.scan_id,
      passId: row.pass_id,
      eventId: row.event_id,
      rawCode: row.raw_code,
      result: row.result,
      reason: row.reason,
      scannedAt: row.scanned_at,
    };
  }

  const Cloud = {};

  Cloud.isConfigured = function () {
    return configured;
  };

  Cloud.getUser = function () {
    return currentUser;
  };

  Cloud.restoreSession = async function () {
    if (!configured) return null;
    const result = await client.auth.getSession();
    throwIfError(result);
    currentUser = result.data.session ? result.data.session.user : null;
    return currentUser;
  };

  Cloud.signIn = async function (email, password) {
    const result = await requireClient().auth.signInWithPassword({
      email,
      password,
    });
    throwIfError(result);
    currentUser = result.data.user;
    return currentUser;
  };

  Cloud.signUp = async function (details) {
    const result = await requireClient().auth.signUp({
      email: details.email,
      password: details.password,
      options: {
        data: {
          full_name: details.fullName,
          role: details.role,
        },
      },
    });
    throwIfError(result);
    currentUser = result.data.session ? result.data.user : null;
    return result.data;
  };

  Cloud.signOut = async function () {
    const result = await requireClient().auth.signOut();
    throwIfError(result);
    currentUser = null;
    window.EventPass.Store.clearAccountCache();
  };

  Cloud.loadWorkspace = async function () {
    const user = requireUser();
    const db = requireClient();
    const results = await Promise.all([
      db.from("events").select("*").order("created_at", { ascending: false }),
      db.from("passes").select("*"),
      db
        .from("scan_records")
        .select("*")
        .order("scanned_at", { ascending: false }),
      db.from("profiles").select("*").eq("id", user.id).single(),
    ]);
    results.forEach(throwIfError);

    const events = results[0].data.map(mapEvent);
    const passes = results[1].data.map(mapPass);
    const scans = results[2].data.map(mapScan);
    const profileRow = results[3].data;
    const profile = {
      fullName: profileRow.full_name || "",
      email: profileRow.email || user.email || "",
      phone: profileRow.phone || "",
      organization: profileRow.organization || "",
    };

    window.EventPass.Store.saveEvents(events);
    window.EventPass.Store.savePasses(passes);
    window.EventPass.Store.saveScans(scans);
    window.EventPass.Store.saveProfile(profile);
    window.EventPass.Store.savePrefs({
      role: profileRow.role || "attendee",
      attendeeName: profile.fullName,
      attendeeContact: user.email || "",
      lastEventId: events[0] ? events[0].eventId : "",
    });

    return { events, passes, scans, profile };
  };

  Cloud.saveEvent = async function (event) {
    const user = requireUser();
    const row = {
      event_id: event.eventId,
      owner_id: user.id,
      name: event.name,
      date: event.date,
      venue: event.venue,
      capacity: event.capacity,
      issued_count: event.issuedCount || 0,
      checked_in_count: event.checkedInCount || 0,
      created_at: event.createdAt || new Date().toISOString(),
    };
    return throwIfError(
      await requireClient()
        .from("events")
        .upsert(row, { onConflict: "event_id" }),
    );
  };

  Cloud.issuePass = async function (pass) {
    const result = await requireClient().rpc("issue_event_pass", {
      p_event_id: pass.eventId,
      p_pass_id: pass.passId,
      p_attendee_name: pass.attendeeName,
      p_contact: pass.contact || "",
      p_code: pass.code,
      p_signature: pass.signature,
    });
    throwIfError(result);
    return mapPass(result.data);
  };

  Cloud.registerPass = async function (pass) {
    const result = await requireClient().rpc("register_event_pass", {
      p_event_id: pass.eventId,
      p_pass_id: pass.passId,
      p_attendee_name: pass.attendeeName,
      p_contact: pass.contact,
      p_code: pass.code,
      p_signature: pass.signature,
    });
    throwIfError(result);
    return mapPass(result.data);
  };

  Cloud.revokePass = async function (passId) {
    const result = await requireClient().rpc("revoke_event_pass", {
      p_pass_id: passId,
    });
    return mapPass(throwIfError(result));
  };

  Cloud.reissuePass = async function (oldPassId, newPass) {
    const result = await requireClient().rpc("reissue_event_pass", {
      p_old_pass_id: oldPassId,
      p_new_pass_id: newPass.passId,
      p_code: newPass.code,
      p_signature: newPass.signature,
    });
    return mapPass(throwIfError(result));
  };

  Cloud.checkIn = async function (eventId, rawCode) {
    const result = await requireClient().rpc("check_in_event_pass", {
      p_event_id: eventId,
      p_raw_code: String(rawCode || "").trim(),
    });
    const payload = throwIfError(result);
    return Object.assign({}, payload, {
      pass: payload.pass ? mapPass(payload.pass) : null,
    });
  };

  Cloud.saveProfile = async function (profile) {
    const user = requireUser();
    const role = window.EventPass.Store.getPrefs().role;
    const result = await requireClient()
      .from("profiles")
      .update({
        full_name: profile.fullName,
        email: profile.email,
        phone: profile.phone,
        organization: profile.organization,
        role,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id)
      .select("*")
      .single();
    return throwIfError(result);
  };

  Cloud.saveRole = async function (role) {
    const user = requireUser();
    const result = await requireClient()
      .from("profiles")
      .update({ role, updated_at: new Date().toISOString() })
      .eq("id", user.id);
    return throwIfError(result);
  };

  window.EventPass.Cloud = Cloud;
})();
