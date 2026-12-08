/* LearnHere backend flag (one switch for every backend-dependent part of the site).
 *
 *   window.LH_BACKEND = "static";  -> static hosting (GitHub Pages, learnhere.ca today).
 *                                     No /api calls at all. Enrol, Sign in, My Courses, Verify,
 *                                     the final-exam and certificate links, and checkout are hidden,
 *                                     and /api pages show an honest "opens when your council enrols" note.
 *   window.LH_BACKEND = "server";  -> the LearnHere backend (learnhere-server) is serving the site.
 *                                     Everything behaves as before this flag existed.
 *
 * The committed file says "static". learnhere-server answers /assets/backend-config.js itself with
 * "server", so moving learnhere.ca to the backend turns the flag on with no file edit.
 * Emergency override: set LEARNHERE_BACKEND_FLAG=static on the server to force the static view.
 * This script is loaded in <head> without defer, so the class is set before the page paints.
 */
(function () {
  "use strict";
  var mode = window.LH_BACKEND === "server" ? "server" : "static";
  window.LH_BACKEND = mode;
  var root = document.documentElement;
  root.classList.add(mode === "server" ? "lh-backend-server" : "lh-backend-static");
})();
