(function () {
  "use strict";

  window.EventPass = window.EventPass || {};

  const App = {};
  const organizerRoutes = [
    "events",
    "create-event",
    "edit-event",
    "issue-passes",
    "scanner",
    "dashboard",
  ];
  const routeLabels = {
    events: "Events",
    "create-event": "Create event",
    "edit-event": "Edit event",
    "issue-passes": "Issue passes",
    scanner: "Scanner",
    dashboard: "Check-in Dashboard",
    profile: "Your profile",
  };
  let cameraScanner = null;
  let checkingCamera = false;
  let currentRoute = "home";
  let dashboardEventId = "";
  let dashboardFilters = { search: "", status: "All" };
  let requestedPassId = "";

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(
      /[&<>"']/g,
      function (character) {
        return {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[character];
      },
    );
  }

  function showAlert(message, kind) {
    const banner = document.getElementById("alertBanner");
    banner.className = "alert alert-" + (kind || "success");
    banner.textContent = message;
    banner.classList.remove("d-none");
  }

  function showAuthMessage(message, kind) {
    const target = document.getElementById("authMessage");
    if (!target) return;
    target.textContent = message;
    target.className = "auth-message" + (kind ? " auth-message-" + kind : "");
  }

  async function enterAccount() {
    await window.EventPass.Cloud.loadWorkspace();
    document.body.classList.remove("auth-required");
    const route = window.location.hash.replace(/^#/, "");
    render(route && route !== "auth" ? route : "home");
  }

  function syncWorkspaceUI() {
    const role = window.EventPass.Store.getPrefs().role;
    const navHeading =
      role === "attendee" ? "Attendee space" : "Organizer workspace";
    document.body.classList.toggle("role-attendee", role === "attendee");
    document.body.classList.toggle("role-organizer", role !== "attendee");

    document.querySelectorAll("[data-role-nav]").forEach(function (link) {
      link.hidden = link.getAttribute("data-role-nav") !== role;
    });
    document.getElementById("navHeading").textContent = navHeading;
    document.getElementById("mobileNavHeading").textContent = navHeading;
    document.querySelector("[data-return-attendee]").hidden =
      role !== "organizer";
    document.querySelector(".organizer-menu-toggle span").textContent =
      role === "organizer" ? "Organizer tools" : "For organizers";
  }

  function syncTheme() {
    const darkMode = Boolean(window.EventPass.Store.getPrefs().darkMode);
    const button = document.querySelector("[data-theme-toggle]");
    document.body.classList.toggle("theme-dark", darkMode);
    button.innerHTML = darkMode
      ? '<i class="bi bi-sun" aria-hidden="true"></i>'
      : '<i class="bi bi-moon-stars" aria-hidden="true"></i>';
    button.setAttribute(
      "aria-label",
      darkMode ? "Use light mode" : "Use dark mode",
    );
    button.title = darkMode ? "Use light mode" : "Use dark mode";
  }

  function closeOrganizerMenu() {
    const menu = document.getElementById("organizerMenu");
    const toggle = document.getElementById("organizerMenuToggle");
    if (!menu.hidden) {
      menu.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    }
  }

  function stopCamera(statusMessage) {
    checkingCamera = false;
    const scanner = cameraScanner;
    cameraScanner = null;

    const startButton = document.getElementById("startCamera");
    const stopButton = document.getElementById("stopCamera");
    const prompt = document.getElementById("cameraPrompt");
    const message = document.getElementById("cameraMessage");
    if (startButton) {
      startButton.classList.remove("d-none");
      startButton.disabled = false;
      startButton.textContent = "Start camera";
    }
    if (stopButton) {
      stopButton.classList.add("d-none");
      stopButton.textContent = "Stop camera";
    }
    if (prompt) prompt.hidden = false;
    if (message && statusMessage) message.textContent = statusMessage;

    if (!scanner) return Promise.resolve();

    return scanner
      .stop()
      .catch(function () {})
      .then(function () {
        try {
          scanner.clear();
        } catch (error) {
          // The camera may already have been stopped by the browser.
        }
      });
  }

  function showQRCode(element, code) {
    if (!element || !window.QRCode) {
      if (element)
        element.textContent =
          "QR display is unavailable. Copy the pass code instead.";
      return;
    }

    element.innerHTML = "";
    new window.QRCode(element, {
      text: code,
      width: 224,
      height: 224,
      correctLevel: window.QRCode.CorrectLevel.M,
    });
  }

  function showPass(passId) {
    const pass = window.EventPass.Store.getPassById(passId);
    const target = document.getElementById("passDetails");
    if (!pass || !target) return;

    const event = window.EventPass.Store.getEventById(pass.eventId);
    target.className = "content-card pass-details";
    target.innerHTML =
      '<div class="pass-summary"><div><p class="small text-secondary mb-1">' +
      escapeHtml(pass.passId) +
      '</p><h2 class="h4">' +
      escapeHtml(pass.attendeeName) +
      "</h2>" +
      '<p class="mb-1">' +
      escapeHtml(event ? event.name : pass.eventId) +
      "</p>" +
      '<p class="text-secondary">' +
      escapeHtml(event ? event.date.replace("T", " ") : "") +
      "</p>" +
      '<span class="status-pill status-' +
      escapeHtml(pass.status.toLowerCase()) +
      '">' +
      escapeHtml(pass.status) +
      '</span></div><div id="passQr" class="qr-box" aria-label="Pass QR code"></div></div>' +
      '<p class="small text-secondary mt-3 mb-1">Pass code</p><code class="pass-code">' +
      escapeHtml(pass.code) +
      "</code>";
    showQRCode(document.getElementById("passQr"), pass.code);
  }

  function showIssuedPass(pass) {
    const target = document.getElementById("issuedPass");
    if (!target) return;

    target.className = "issued-pass";
    target.innerHTML =
      '<p class="mb-1"><strong>' +
      escapeHtml(pass.attendeeName) +
      "</strong></p>" +
      '<p class="small text-secondary">' +
      escapeHtml(pass.passId) +
      "</p>" +
      '<div id="issuedPassQr" class="qr-box" aria-label="New pass QR code"></div>' +
      '<code class="pass-code">' +
      escapeHtml(pass.code) +
      "</code>";
    showQRCode(document.getElementById("issuedPassQr"), pass.code);
  }

  function renderScanHistory(eventId) {
    const target = document.getElementById("scanHistory");
    if (!target) return;

    const scans = window.EventPass.Store.getScans(eventId).slice(0, 5);
    if (scans.length === 0) {
      target.innerHTML =
        '<p class="small text-secondary mb-0">No scans recorded for this event yet.</p>';
      return;
    }

    target.innerHTML =
      '<h3 class="h6">Recent scans</h3><ul class="scan-history">' +
      scans
        .map(function (scan) {
          const className =
            scan.result === "Valid"
              ? "status-valid"
              : scan.result === "Already used"
                ? "status-used"
                : "status-invalid";
          return (
            "<li><span>" +
            escapeHtml(scan.passId || "Unknown pass") +
            '</span><span class="status-pill ' +
            className +
            '">' +
            escapeHtml(scan.result) +
            "</span></li>"
          );
        })
        .join("") +
      "</ul>";
  }

  function showScanResult(result) {
    const target = document.getElementById("scanResult");
    if (!target) return;

    const className =
      result.status === "Valid"
        ? "scan-valid"
        : result.status === "Already used"
          ? "scan-used"
          : "scan-invalid";
    target.className = "scan-result " + className;
    target.innerHTML =
      "<strong>" +
      escapeHtml(result.status) +
      '</strong><p class="mb-0">' +
      escapeHtml(result.message) +
      "</p>" +
      (result.pass
        ? '<p class="small mb-0 mt-2">' +
          escapeHtml(result.pass.attendeeName) +
          " · " +
          escapeHtml(result.pass.passId) +
          "</p>"
        : "");
  }

  async function checkIn(rawCode) {
    const eventSelect = document.getElementById("scanEvent");
    const eventId = eventSelect ? eventSelect.value : "";
    let result;
    try {
      result = await window.EventPass.Cloud.checkIn(eventId, rawCode);
      await window.EventPass.Cloud.loadWorkspace();
    } catch (error) {
      result = {
        status: "Invalid",
        message: error.message || "The pass could not be checked. Try again.",
      };
    }
    showScanResult(result);
    renderScanHistory(eventId);
    const input = document.getElementById("scanCode");
    if (input) input.value = "";
  }

  function render(route) {
    stopCamera();
    currentRoute = route || "home";
    let activeRoute = currentRoute;
    const views = window.EventPass.Views;
    const target = document.getElementById("screenContent");

    const signedIn = Boolean(window.EventPass.Cloud.getUser());
    const showAuth = !signedIn || activeRoute === "auth";
    document.body.classList.toggle("auth-required", showAuth);
    if (showAuth) {
      currentRoute = "auth";
      target.innerHTML = views.renderAuth();
      syncTheme();
      return;
    }

    const role = window.EventPass.Store.getPrefs().role;
    if (role === "attendee" && organizerRoutes.indexOf(activeRoute) !== -1) {
      target.innerHTML = views.renderRoleGuard(routeLabels[activeRoute]);
    } else if (activeRoute === "home")
      target.innerHTML = views.renderHome(role);
    else if (activeRoute === "browse-events") {
      target.innerHTML = views.renderBrowseEvents(
        window.EventPass.Store.getPrefs().attendeeContact,
      );
    } else if (activeRoute === "register-event") {
      const prefs = window.EventPass.Store.getPrefs();
      target.innerHTML = views.renderRegistration(
        prefs.lastEventId,
        prefs.attendeeName,
        prefs.attendeeContact,
      );
    } else if (activeRoute === "events")
      target.innerHTML = views.renderEventList();
    else if (activeRoute === "create-event")
      target.innerHTML = views.renderEventForm();
    else if (activeRoute === "edit-event") {
      target.innerHTML = views.renderEventForm(
        window.EventPass.Store.getPrefs().lastEventId,
      );
    } else if (activeRoute === "issue-passes")
      target.innerHTML = views.renderIssuePasses();
    else if (activeRoute === "attendee-pass") {
      const prefs = window.EventPass.Store.getPrefs();
      const contact = prefs.attendeeContact;
      const visiblePasses =
        prefs.role === "organizer"
          ? window.EventPass.Store.getPasses()
          : window.EventPass.Store.getPassesForAttendee(contact);
      target.innerHTML = views.renderAttendeePass(
        requestedPassId,
        contact,
        prefs.role,
      );
      if (
        requestedPassId &&
        visiblePasses.some(function (pass) {
          return pass.passId === requestedPassId;
        })
      )
        showPass(requestedPassId);
      else if (!requestedPassId) {
        const firstPass = visiblePasses[0];
        if (firstPass) showPass(firstPass.passId);
      }
    } else if (activeRoute === "scanner")
      target.innerHTML = views.renderScanner();
    else if (activeRoute === "dashboard") {
      const user = window.EventPass.Cloud.getUser();
      const events = window.EventPass.Store.getEvents().filter(
        function (event) {
          return event.ownerId === user.id;
        },
      );
      const savedEventId = window.EventPass.Store.getPrefs().lastEventId;
      if (
        !events.some(function (event) {
          return event.eventId === dashboardEventId;
        })
      ) {
        dashboardEventId = events.some(function (event) {
          return event.eventId === savedEventId;
        })
          ? savedEventId
          : (events[0] && events[0].eventId) || "";
      }
      target.innerHTML = views.renderDashboard(
        dashboardEventId,
        dashboardFilters,
      );
    } else if (activeRoute === "profile")
      target.innerHTML = views.renderProfile();
    else if (activeRoute === "about") target.innerHTML = views.renderAbout();
    else target.innerHTML = views.renderHome(role);

    document.querySelectorAll("[data-route]").forEach(function (link) {
      link.classList.toggle(
        "active",
        link.getAttribute("data-route") === activeRoute,
      );
    });
    syncWorkspaceUI();
    syncTheme();

    if (activeRoute === "scanner") {
      const eventSelect = document.getElementById("scanEvent");
      if (eventSelect) renderScanHistory(eventSelect.value);
    }
  }

  function validateEventForm(form) {
    const values = new FormData(form);
    const fields = {
      name: {
        value: String(values.get("name") || "").trim(),
        id: "nameError",
        message: "Enter an event name.",
      },
      date: {
        value: String(values.get("date") || "").trim(),
        id: "dateError",
        message: "Choose a date and time.",
      },
      venue: {
        value: String(values.get("venue") || "").trim(),
        id: "venueError",
        message: "Enter a venue.",
      },
      capacity: {
        value: String(values.get("capacity") || "").trim(),
        id: "capacityError",
        message: "Capacity must be a whole number greater than 0.",
      },
    };
    let valid = true;

    Object.keys(fields).forEach(function (name) {
      const field = fields[name];
      const input = form.elements[name];
      let message = field.value ? "" : field.message;
      if (
        name === "capacity" &&
        field.value &&
        (!Number.isInteger(Number(field.value)) || Number(field.value) < 1)
      ) {
        message = field.message;
      }

      document.getElementById(field.id).textContent = message;
      input.setAttribute("aria-invalid", String(Boolean(message)));
      if (message) valid = false;
    });

    return valid
      ? {
          name: fields.name.value,
          date: fields.date.value,
          venue: fields.venue.value,
          capacity: Number(fields.capacity.value),
        }
      : null;
  }

  async function startCamera() {
    const message = document.getElementById("cameraMessage");
    const prompt = document.getElementById("cameraPrompt");
    const startButton = document.getElementById("startCamera");

    if (checkingCamera || cameraScanner) return;

    if (!window.isSecureContext) {
      message.textContent =
        "Camera access needs a secure page. Open EventPass on its HTTPS site or through localhost.";
      document.querySelector(".manual-entry").open = true;
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      message.textContent =
        "This browser does not offer camera access. You can still enter the pass code below.";
      document.querySelector(".manual-entry").open = true;
      return;
    }
    if (!window.Html5Qrcode) {
      message.textContent =
        "The QR scanner could not load. Check your internet connection or enter the pass code below.";
      document.querySelector(".manual-entry").open = true;
      return;
    }

    const scanner = new window.Html5Qrcode("cameraReader", {
      formatsToSupport: [window.Html5QrcodeSupportedFormats.QR_CODE],
      verbose: false,
    });
    cameraScanner = scanner;
    checkingCamera = true;
    prompt.hidden = true;
    startButton.disabled = true;
    startButton.textContent = "Starting camera…";
    const stopButton = document.getElementById("stopCamera");
    stopButton.textContent = "Cancel";
    stopButton.classList.remove("d-none");
    message.textContent =
      "Waiting for camera permission. Choose Allow in your browser if asked.";

    try {
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 230, height: 230 }, aspectRatio: 1 },
        function (decodedText) {
          if (!checkingCamera) return;
          checkingCamera = false;
          stopCamera();
          checkIn(decodedText);
          const cameraMessage = document.getElementById("cameraMessage");
          if (cameraMessage) {
            cameraMessage.textContent =
              "Pass scanned. Start the camera again for the next attendee.";
          }
        },
        function () {},
      );
      if (cameraScanner !== scanner || !checkingCamera) {
        await scanner.stop().catch(function () {});
        try {
          scanner.clear();
        } catch (error) {
          // The scanner may already have been cleared during navigation.
        }
        return;
      }

      startButton.classList.add("d-none");
      stopButton.textContent = "Stop camera";
      message.textContent = "Point the camera at an EventPass QR code.";
    } catch (error) {
      if (cameraScanner === scanner) {
        stopCamera();
        prompt.hidden = false;
        message.textContent = cameraErrorMessage(error);
        document.querySelector(".manual-entry").open = true;
      }
    }
  }

  function cameraErrorMessage(error) {
    const details = String(
      (error && error.message) || error || "",
    ).toLowerCase();

    if (details.includes("notallowed") || details.includes("permission")) {
      return "Camera permission is blocked. Allow camera access for this site in your browser settings, then try again.";
    }
    if (details.includes("notfound") || details.includes("no camera")) {
      return "No camera was found on this device. You can enter the pass code below.";
    }
    if (details.includes("notreadable") || details.includes("in use")) {
      return "The camera is busy in another app. Close that app and try again.";
    }
    if (details.includes("secure") || details.includes("https")) {
      return "Camera access needs a secure page. Open EventPass on its HTTPS site or through localhost.";
    }

    return "The camera could not start. Check browser permission and close any app already using the camera.";
  }

  function attachEvents() {
    document.addEventListener("click", async function (event) {
      if (event.target.closest("[data-sign-out]")) {
        try {
          await window.EventPass.Cloud.signOut();
          window.location.hash = "auth";
          render("auth");
        } catch (error) {
          showAlert(error.message || "Could not sign out.", "warning");
        }
        return;
      }

      const menuToggle = event.target.closest("[data-organizer-menu-toggle]");
      if (menuToggle) {
        const menu = document.getElementById("organizerMenu");
        menu.hidden = !menu.hidden;
        menuToggle.setAttribute("aria-expanded", String(!menu.hidden));
        return;
      }

      if (!event.target.closest(".organizer-menu-anchor")) closeOrganizerMenu();

      const themeToggle = event.target.closest("[data-theme-toggle]");
      if (themeToggle) {
        const darkMode = !window.EventPass.Store.getPrefs().darkMode;
        window.EventPass.Store.savePrefs({ darkMode: darkMode });
        syncTheme();
        return;
      }

      if (event.target.closest("[data-return-attendee]")) {
        window.EventPass.Store.savePrefs({ role: "attendee" });
        try {
          await window.EventPass.Cloud.saveRole("attendee");
        } catch (error) {
          showAlert(
            error.message || "Could not save this workspace choice.",
            "warning",
          );
        }
        window.location.hash = "home";
        render("home");
        return;
      }

      const registerButton = event.target.closest("[data-register-event]");
      if (registerButton) {
        const eventId = registerButton.getAttribute("data-register-event");
        window.EventPass.Store.savePrefs({
          lastEventId: eventId,
          role: "attendee",
        });
        window.location.hash = "register-event";
        render("register-event");
        return;
      }

      const routeLink = event.target.closest("[data-route]");
      if (routeLink) {
        event.preventDefault();
        const route = routeLink.getAttribute("data-route");
        const role = routeLink.getAttribute("data-role");
        const eventId = routeLink.getAttribute("data-event-id");
        if (routeLink.hasAttribute("data-organizer-route")) {
          window.EventPass.Store.savePrefs({ role: "organizer" });
          try {
            await window.EventPass.Cloud.saveRole("organizer");
          } catch (error) {
            showAlert(
              error.message || "Could not open organizer tools.",
              "warning",
            );
            return;
          }
        } else if (role) {
          window.EventPass.Store.savePrefs({ role: role });
        }
        if (eventId) window.EventPass.Store.savePrefs({ lastEventId: eventId });
        window.location.hash = route;
        render(route);
        closeOrganizerMenu();

        const menu = document.getElementById("mobileNav");
        if (menu.classList.contains("show") && window.bootstrap) {
          window.bootstrap.Offcanvas.getOrCreateInstance(menu).hide();
        }
        return;
      }

      const goButton = event.target.closest("[data-go]");
      if (goButton) {
        const route = goButton.getAttribute("data-go");
        const eventId = goButton.getAttribute("data-event-id");
        window.EventPass.Store.savePrefs({ lastEventId: eventId });
        if (route === "dashboard") dashboardEventId = eventId;
        window.location.hash = route;
        render(route);
        return;
      }

      const editButton = event.target.closest("[data-edit-event]");
      if (editButton) {
        window.EventPass.Store.savePrefs({
          lastEventId: editButton.getAttribute("data-edit-event"),
        });
        window.location.hash = "edit-event";
        render("edit-event");
        return;
      }

      const passButton = event.target.closest("[data-show-pass]");
      if (passButton) {
        const passId = passButton.getAttribute("data-show-pass");
        const role = window.EventPass.Store.getPrefs().role;
        const pass = window.EventPass.Store.getPassById(passId);
        if (
          role === "attendee" &&
          !window.EventPass.Store.getPassesForAttendee(
            window.EventPass.Store.getPrefs().attendeeContact,
          ).some(function (item) {
            return item.passId === passId;
          })
        )
          return;
        if (currentRoute === "attendee-pass") showPass(passId);
        else {
          requestedPassId = passId;
          if (pass)
            window.EventPass.Store.savePrefs({ lastEventId: pass.eventId });
          window.location.hash = "attendee-pass";
          render("attendee-pass");
        }
      }

      const openPassButton = event.target.closest("[data-open-pass]");
      if (openPassButton) {
        requestedPassId = openPassButton.getAttribute("data-open-pass");
        window.location.hash = "attendee-pass";
        render("attendee-pass");
      }

      const resetButton = event.target.closest("[data-reset-demo]");
      if (
        resetButton &&
        window.confirm(
          "Reset all events, passes, and scan history to the sample data?",
        )
      ) {
        window.EventPass.Store.resetDemoData();
        render("home");
        showAlert("Sample data has been reset.", "success");
      }

      if (event.target.closest("[data-switch-organizer]")) {
        window.EventPass.Store.savePrefs({ role: "organizer" });
        try {
          await window.EventPass.Cloud.saveRole("organizer");
        } catch (error) {
          showAlert(
            error.message || "Could not switch to organizer tools.",
            "warning",
          );
        }
        render(currentRoute);
      }

      const revokeButton = event.target.closest("[data-revoke-pass]");
      if (revokeButton) {
        const passId = revokeButton.getAttribute("data-revoke-pass");
        const result = window.EventPass.Store.revokePass(passId);
        if (result.ok) {
          try {
            await window.EventPass.Cloud.revokePass(passId);
            await window.EventPass.Cloud.loadWorkspace();
          } catch (error) {
            await window.EventPass.Cloud.loadWorkspace();
            render("dashboard");
            showAlert(
              error.message || "The pass could not be revoked.",
              "warning",
            );
            return;
          }
        }
        render("dashboard");
        showAlert(
          result.ok ? "Pass revoked." : result.error,
          result.ok ? "success" : "warning",
        );
      }

      const reissueButton = event.target.closest("[data-reissue-pass]");
      if (reissueButton) {
        const oldPassId = reissueButton.getAttribute("data-reissue-pass");
        const result = window.EventPass.Store.reissuePass(oldPassId);
        if (result.ok) {
          try {
            await window.EventPass.Cloud.reissuePass(oldPassId, result.newPass);
            await window.EventPass.Cloud.loadWorkspace();
          } catch (error) {
            await window.EventPass.Cloud.loadWorkspace();
            render("dashboard");
            showAlert(
              error.message || "The pass could not be reissued.",
              "warning",
            );
            return;
          }
        }
        render("dashboard");
        showAlert(
          result.ok
            ? "Replacement pass created: " + result.newPass.passId
            : result.error,
          result.ok ? "success" : "warning",
        );
      }

      const viewPassButton = event.target.closest("[data-view-pass]");
      if (viewPassButton) {
        requestedPassId = viewPassButton.getAttribute("data-view-pass");
        const pass = window.EventPass.Store.getPassById(requestedPassId);
        if (pass)
          window.EventPass.Store.savePrefs({ lastEventId: pass.eventId });
        window.location.hash = "attendee-pass";
        render("attendee-pass");
      }

      if (event.target.closest("[data-reset-filters]")) {
        dashboardFilters = { search: "", status: "All" };
        render("dashboard");
      }

      if (event.target.closest("#exportCsv")) exportEventCsv();

      const filterButton = event.target.closest("[data-status-filter]");
      if (filterButton) {
        dashboardFilters.status =
          filterButton.getAttribute("data-status-filter");
        render("dashboard");
      }

      if (event.target.closest("#startCamera")) startCamera();
      const stopButton = event.target.closest("#stopCamera");
      if (stopButton) {
        const wasWaiting = stopButton.textContent === "Cancel";
        stopCamera(
          wasWaiting
            ? "Camera request canceled. Select Start Camera to try again."
            : "Camera stopped. Select Start Camera to scan again.",
        );
      }
    });

    document.addEventListener("submit", async function (event) {
      if (event.target.id === "loginForm") {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.target).entries());
        const button = event.target.querySelector('[type="submit"]');
        button.disabled = true;
        showAuthMessage("Signing in…");
        try {
          await window.EventPass.Cloud.signIn(values.email, values.password);
          await enterAccount();
        } catch (error) {
          showAuthMessage(error.message || "Could not sign in.", "error");
        } finally {
          button.disabled = false;
        }
      }

      if (event.target.id === "signupForm") {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.target).entries());
        const button = event.target.querySelector('[type="submit"]');
        button.disabled = true;
        showAuthMessage("Creating your account…");
        try {
          const result = await window.EventPass.Cloud.signUp(values);
          if (result.session) await enterAccount();
          else
            showAuthMessage(
              "Account created. Check your email to confirm it, then sign in.",
              "success",
            );
        } catch (error) {
          showAuthMessage(
            error.message || "Could not create the account.",
            "error",
          );
        } finally {
          button.disabled = false;
        }
      }

      if (event.target.id === "eventForm") {
        event.preventDefault();
        const values = validateEventForm(event.target);
        if (!values) return;

        const eventId = event.target.getAttribute("data-event-id");
        if (eventId) values.eventId = eventId;
        const savedEvent = window.EventPass.Store.saveEvent(values);
        try {
          await window.EventPass.Cloud.saveEvent(savedEvent);
          await window.EventPass.Cloud.loadWorkspace();
        } catch (error) {
          await window.EventPass.Cloud.loadWorkspace();
          showAlert(
            error.message || "The event could not be saved.",
            "warning",
          );
          return;
        }
        window.location.hash = "events";
        render("events");
        showAlert(
          eventId ? "Event details updated." : "Event created.",
          "success",
        );
      }

      if (event.target.id === "issuePassForm") {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.target).entries());
        const result = window.EventPass.Store.issuePass(values);
        const message = document.getElementById("issueMessage");
        if (!result.ok) {
          message.className = "alert alert-warning mt-3";
          message.textContent = result.error;
          return;
        }

        try {
          await window.EventPass.Cloud.issuePass(result.pass);
          await window.EventPass.Cloud.loadWorkspace();
        } catch (error) {
          await window.EventPass.Cloud.loadWorkspace();
          message.className = "alert alert-warning mt-3";
          message.textContent = error.message || "The pass could not be saved.";
          return;
        }

        message.className = "alert alert-success mt-3";
        message.textContent =
          "Pass created for " + result.pass.attendeeName + ".";
        event.target.reset();
        document.getElementById("passEvent").value = values.eventId;
        showIssuedPass(result.pass);
      }

      if (event.target.id === "profileForm") {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.target).entries());
        window.EventPass.Store.saveProfile(values);
        try {
          await window.EventPass.Cloud.saveProfile(
            window.EventPass.Store.getProfile(),
          );
        } catch (error) {
          showAlert(
            error.message || "The profile could not be saved.",
            "warning",
          );
          return;
        }
        render("profile");
        showAlert("Profile saved.", "success");
      }

      if (event.target.id === "registerEventForm") {
        event.preventDefault();
        const form = event.target;
        const values = Object.fromEntries(new FormData(form).entries());
        values.eventId = form.getAttribute("data-event-id");
        values.attendeeName = String(values.attendeeName || "").trim();
        values.contact = String(values.contact || "")
          .trim()
          .toLowerCase();
        const nameError = document.getElementById("registerNameError");
        const emailError = document.getElementById("registerEmailError");
        const error = document.getElementById("registerError");
        nameError.textContent = values.attendeeName ? "" : "Enter your name.";
        emailError.textContent = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
          values.contact,
        )
          ? ""
          : "Enter a valid email address.";
        if (nameError.textContent || emailError.textContent) return;

        const result = window.EventPass.Store.registerForEvent(values);
        if (!result.ok) {
          error.textContent = result.error;
          return;
        }
        try {
          await window.EventPass.Cloud.registerPass(result.pass);
          await window.EventPass.Cloud.loadWorkspace();
        } catch (error) {
          await window.EventPass.Cloud.loadWorkspace();
          render("register-event");
          const registerError = document.getElementById("registerError");
          if (registerError)
            registerError.textContent =
              error.message || "Registration could not be saved.";
          return;
        }
        window.EventPass.Store.savePrefs({
          attendeeName: values.attendeeName,
          attendeeContact: values.contact,
          role: "attendee",
        });
        requestedPassId = result.pass.passId;
        window.location.hash = "attendee-pass";
        render("attendee-pass");
        showAlert(
          "Your pass is ready. Its code is " + result.pass.passId + ".",
          "success",
        );
      }

      if (event.target.id === "scanForm") {
        event.preventDefault();
        checkIn(document.getElementById("scanCode").value);
      }
    });

    document.addEventListener("change", function (event) {
      if (event.target.id === "scanEvent") {
        window.EventPass.Store.savePrefs({ lastEventId: event.target.value });
        renderScanHistory(event.target.value);
      }
      if (event.target.id === "dashboardEvent") {
        dashboardEventId = event.target.value;
        window.EventPass.Store.savePrefs({ lastEventId: dashboardEventId });
        render("dashboard");
      }
    });

    document.addEventListener("input", function (event) {
      if (event.target.id !== "dashboardSearch") return;

      dashboardFilters.search = event.target.value;
      const cursor = event.target.selectionStart;
      render("dashboard");
      const searchInput = document.getElementById("dashboardSearch");
      searchInput.focus();
      if (cursor !== null) searchInput.setSelectionRange(cursor, cursor);
    });

    window.addEventListener("hashchange", function () {
      render(window.location.hash.replace(/^#/, "") || "home");
    });

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") return;
      const menu = document.getElementById("organizerMenu");
      if (menu.hidden) return;
      closeOrganizerMenu();
      document.getElementById("organizerMenuToggle").focus();
    });

    window.addEventListener("eventpass:storage-error", function (event) {
      const message =
        event.detail && event.detail.message
          ? event.detail.message
          : "Browser storage is unavailable. Changes may not be saved.";
      showAlert(message, "warning");
    });
  }

  function exportEventCsv() {
    if (!dashboardEventId) return;

    const csv = window.EventPass.Store.buildEventCsv(dashboardEventId);
    const file = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    const safeEventId = dashboardEventId.replace(/[^a-zA-Z0-9_-]/g, "-");
    link.href = url;
    link.download = "eventpass-" + safeEventId + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showAlert("CSV exported for " + dashboardEventId + ".", "success");
  }

  App.start = async function () {
    attachEvents();
    syncTheme();
    try {
      await window.EventPass.Cloud.restoreSession();
      if (window.EventPass.Cloud.getUser()) {
        await window.EventPass.Cloud.loadWorkspace();
        const route = window.location.hash.replace(/^#/, "");
        render(route && route !== "auth" ? route : "home");
      } else {
        window.location.hash = "auth";
        render("auth");
      }
    } catch (error) {
      document.body.classList.add("auth-required");
      render("auth");
      showAuthMessage(
        "Could not connect to Supabase. Check that the database setup SQL has been run.",
        "error",
      );
      console.error("EventPass startup failed:", error);
    }
  };

  window.EventPass.App = App;
  document.addEventListener("DOMContentLoaded", App.start);
})();
