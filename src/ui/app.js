// The root render pass: clears #root and rebuilds the whole view from
// `state`. Every interaction ends by calling render() (or, for keystroke-
// rate updates, renderGridInPlace()).

import { root, state } from "../state.js";
import { el } from "../lib/dom.js";
import { isApproved } from "../lib/members.js";
import { renderCapsMissing, renderLoading, renderPending, renderRejected, renderSyncNotice } from "./screens.js";
import { renderAuth } from "./auth.js";
import { renderHeader } from "./header.js";
import { renderPhaseStatus, renderFilterBar } from "./filters.js";
import { renderGrid, shelfScrollPositions, restoreShelfScroll } from "./grid.js";
import { renderModal, snapshotModal, restoreModal } from "./modal.js";
import { syncHistory } from "./navigation.js";
import { renderTour, afterTourDrawn } from "./tour.js";

export function render() {
  draw();
  syncHistory();
}

function draw() {
  var shelfScroll = shelfScrollPositions();
  var modalSnap = snapshotModal();
  document.documentElement.classList.toggle("modal-open", !!state.modal);
  root.innerHTML = "";
  if (state.capsMissing) { root.appendChild(renderCapsMissing()); return; }
  if (!state.ready) { root.appendChild(renderLoading()); return; }
  if (!state.uid) { root.appendChild(renderAuth()); return; }

  // Signed in but no members row yet: name + role first. The modal is set
  // here directly — going through an open*() helper would call render()
  // straight back and recurse.
  if (!state.myProfile) {
    if (!(state.modal && state.modal.type === "onboarding")) {
      state.modal = { type: "onboarding", name: "", role: "", error: "" };
    }
    root.appendChild(renderModal());
    restoreModal(modalSnap);
    return;
  }
  if (state.myProfile.status === "rejected") { root.appendChild(renderRejected()); return; }
  if (!isApproved()) { root.appendChild(renderPending()); return; }

  var app = el("div", { class: "app" });
  app.appendChild(renderHeader());
  if (state.syncFailed) app.appendChild(renderSyncNotice());
  var status = renderPhaseStatus();
  if (status) app.appendChild(status);
  app.appendChild(renderFilterBar());
  app.appendChild(renderGrid());
  root.appendChild(app);
  restoreShelfScroll(shelfScroll);

  if (state.modal) {
    root.appendChild(renderModal());
    restoreModal(modalSnap);
  }
  // The guided tour lies over everything, modal included (see tour.js).
  if (state.tour) {
    root.appendChild(renderTour());
    afterTourDrawn();
  }
}

export function renderGridInPlace() {
  var shelfScroll = shelfScrollPositions();
  var oldGrid = root.querySelector(".recipes");
  var newGrid = renderGrid();
  if (oldGrid) oldGrid.replaceWith(newGrid);
  restoreShelfScroll(shelfScroll);
}
