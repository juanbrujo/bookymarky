// Static files do not go through the Worker, so the move to HTTPS also happens here.
if (location.protocol === "http:" && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname))
  location.protocol = "https:";

// georg-ds starts on "system"; here dark is preferred until the person picks something else in Settings.
try {
  if (!localStorage.getItem("georg-theme")) localStorage.setItem("georg-theme", "dark");
} catch {
  // Without storage, georg-theme.js follows the system.
}
