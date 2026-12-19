// "Add a recipe" form: an optional quick fill (LLM: free text and/or photos
// of a printed recipe), then title, phases, tags, ingredients, instructions,
// prep time and, last, a photo of the dish. The same form edits a saved
// recipe (`m.editId`, see openEditRecipe), minus the quick fill and photo.

import { PHASES } from "../config.js";
import { state, root } from "../state.js";
import { el } from "../lib/dom.js";
import { allTags, recipePhases, instructionSteps, joinSteps } from "../lib/recipes.js";
import { Backend } from "../backend/index.js";
import { closeModal, openDetail, renderModalInPlace } from "./modal.js";
import { photoPicker } from "./photo-picker.js";
import { SCAN_PHOTO } from "../lib/photos.js";

var MAX_SCANS = 3;
var CAMERA_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';

export function renderAddForm(m) {
  var wrap = el("div");
  wrap.appendChild(el("div", { class: "panel-head" }, [
    el("h2", { text: m.editId ? "Edit recipe" : "Add a recipe" }),
    el("button", { class: "close-x", attrs: { "aria-label": "Close" }, text: "✕", on: { click: closeModal } })
  ]));

  if (!m.editId) wrap.appendChild(renderQuickFill(m));

  var titleField = el("label", { class: "field" }, [ el("span", { class: "lbl", text: "Title" }) ]);
  var titleInput = el("input", { attrs: { type: "text", placeholder: "e.g. Soft rice congee with poached chicken" } });
  titleInput.value = m.title;
  titleInput.addEventListener("input", function(e){ m.title = e.target.value; });
  titleField.appendChild(titleInput);
  wrap.appendChild(titleField);

  // Phases run strictest → most relaxed: a recipe fine in one phase is fine in
  // every later one, so the form only asks for the earliest.
  var phaseField = el("label", { class: "field" }, [ el("span", { class: "lbl" }, [document.createTextNode("Suitable from phase "), el("span", { class: "hint", text: "— required, all later phases are included" })]) ]);
  var phaseSelect = el("select");
  phaseSelect.appendChild(el("option", { text: "Pick the earliest phase…", attrs: { value: "", disabled: "" } }));
  PHASES.forEach(function(p){
    phaseSelect.appendChild(el("option", { text: p.label, attrs: { value: p.id } }));
  });
  phaseSelect.value = m.phase;
  phaseSelect.addEventListener("change", function(e){ m.phase = e.target.value; });
  phaseField.appendChild(phaseSelect);
  wrap.appendChild(phaseField);

  var tagField = el("label", { class: "field" }, [ el("span", { class: "lbl" }, [document.createTextNode("Tags "), el("span", { class: "hint", text: "— required, pick or add" })]) ]);
  var tagGrid = el("div", { class: "check-grid" });
  function addTagPill(tag) {
    var pill = el("label", { class: "check-pill" }, [
      el("input", { attrs: { type: "checkbox" } }),
      document.createTextNode(tag)
    ]);
    var input = pill.querySelector("input");
    input.checked = !!m.tags[tag];
    pill.dataset.checked = String(!!m.tags[tag]);
    input.addEventListener("change", function(){
      m.tags[tag] = input.checked;
      pill.dataset.checked = String(input.checked);
    });
    tagGrid.appendChild(pill);
  }
  allTags().forEach(addTagPill);
  tagField.appendChild(tagGrid);

  var addTagRow = el("div", { class: "add-tag-row" });
  var newTagInput = el("input", { attrs: { type: "text", placeholder: "Add a custom tag" } });
  newTagInput.value = m.customTagInput;
  newTagInput.addEventListener("input", function(e){ m.customTagInput = e.target.value; });
  var addTagBtn = el("button", { class: "btn btn-sm", attrs: { type: "button" }, text: "Add", on: { click: function(){
    var t = m.customTagInput.trim();
    if (!t) return;
    m.tags[t] = true;
    m.customTagInput = "";
    addTagPill(t);
    newTagInput.value = "";
  } } });
  addTagRow.appendChild(newTagInput);
  addTagRow.appendChild(addTagBtn);
  tagField.appendChild(addTagRow);
  wrap.appendChild(tagField);

  var ingField = el("label", { class: "field" }, [ el("span", { class: "lbl" }, [document.createTextNode("Ingredients "), el("span", { class: "hint", text: "— required, one per line" })]) ]);
  var ingArea = el("textarea", { attrs: { placeholder: "200g white rice\n1 chicken breast\n1L water\nsalt" } });
  ingArea.value = m.ingredients;
  ingArea.addEventListener("input", function(e){ m.ingredients = e.target.value; });
  ingField.appendChild(ingArea);
  wrap.appendChild(ingField);

  wrap.appendChild(renderStepFields(m));

  var prepField = el("label", { class: "field" }, [ el("span", { class: "lbl" }, [document.createTextNode("Prep time in minutes "), el("span", { class: "hint", text: "— optional" })]) ]);
  var prepInput = el("input", { attrs: { type: "number", min: "0", placeholder: "20" } });
  prepInput.value = m.prepMinutes;
  prepInput.addEventListener("input", function(e){ m.prepMinutes = e.target.value; });
  prepField.appendChild(prepInput);
  wrap.appendChild(prepField);

  var servField = el("label", { class: "field" }, [ el("span", { class: "lbl", text: "Serves (people)" }) ]);
  var servInput = el("input", { attrs: { type: "number", min: "1", max: "50", placeholder: "2" } });
  servInput.value = m.servings;
  servInput.addEventListener("input", function(e){ m.servings = e.target.value; });
  servField.appendChild(servInput);
  wrap.appendChild(servField);

  if (!m.editId) wrap.appendChild(renderPhotoField(m));

  if (m.error) wrap.appendChild(el("div", { class: "form-error", text: m.error }));

  wrap.appendChild(el("button", {
    class: "btn btn-primary btn-block",
    attrs: m.saving ? { type: "button", disabled: "" } : { type: "button" },
    text: m.saving ? "Saving…" : (m.editId ? "Save changes" : "Save recipe"),
    on: { click: function(){ if (!m.saving) submitAddRecipe(m); } }
  }));
  return wrap;
}

// Instructions, one field per step (m.steps). Enter in a step starts the
// next one right after it (Shift+Enter is a line break within the step);
// Backspace in an empty step removes it. Saved as one text, a step per
// paragraph (joinSteps), so the stored recipe doesn't change shape.
function renderStepFields(m) {
  if (!m.steps) m.steps = instructionSteps(m.instructions);
  if (!m.steps.length) m.steps.push("");

  function focusStep(i) {
    renderModalInPlace();
    var area = root.querySelector('.step-field textarea[data-step="' + i + '"]');
    if (area) { area.focus(); area.setSelectionRange(area.value.length, area.value.length); }
  }

  var field = el("div", { class: "field" }, [
    el("span", { class: "lbl" }, [ document.createTextNode("Steps "), el("span", { class: "hint", text: "— optional, Enter starts the next step" }) ])
  ]);
  var list = el("ol", { class: "step-fields" });
  m.steps.forEach(function(text, i){
    var area = el("textarea", { attrs: { rows: "2", placeholder: i === 0 ? "e.g. Rinse the rice until the water runs clear." : "Next step…", "aria-label": "Step " + (i + 1), "data-step": String(i) } });
    area.value = text;
    area.addEventListener("input", function(e){ m.steps[i] = e.target.value; });
    area.addEventListener("keydown", function(e){
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        m.steps.splice(i + 1, 0, "");
        focusStep(i + 1);
      } else if (e.key === "Backspace" && !area.value && m.steps.length > 1) {
        e.preventDefault();
        m.steps.splice(i, 1);
        focusStep(Math.max(0, i - 1));
      }
    });
    list.appendChild(el("li", { class: "step-field" }, [
      el("span", { class: "step-field-num", attrs: { "aria-hidden": "true" }, text: String(i + 1) }),
      area,
      m.steps.length > 1 ? el("button", { class: "step-field-remove", attrs: { type: "button", "aria-label": "Remove step " + (i + 1) }, text: "✕", on: { click: function(){
        m.steps.splice(i, 1);
        renderModalInPlace();
      } } }) : null
    ]));
  });
  field.appendChild(list);
  field.appendChild(el("button", { class: "btn btn-sm step-add", attrs: { type: "button" }, text: "+ Add step", on: { click: function(){
    m.steps.push("");
    focusStep(m.steps.length - 1);
  } } }));
  return field;
}

// Free text (typed, or dictated with the keyboard's microphone) and/or
// photos of a printed or handwritten recipe -> the form fields below, via
// Backend.structureRecipe(). It only fills the form; the person checks it,
// picks the phases and saves as usual. Scans are never saved — they are not
// the recipe's photo.
function renderQuickFill(m) {
  var box = el("div", { class: "quick-fill" }, [
    el("div", { class: "quick-fill-head" }, [
      el("span", { class: "lbl", text: "Describe it, or scan it" }),
      el("span", { class: "hint", text: "Type or dictate with the microphone on your keyboard, or photograph a printed or handwritten recipe — any language. It gets sorted into the form below, in English." })
    ])
  ]);

  var area = el("textarea", { attrs: {
    placeholder: "e.g. Rice congee. 200 g rice, a chicken breast, a litre of water. Simmer the rice for an hour, poach the chicken in it for the last 20 minutes…",
    "aria-label": "Recipe in your own words"
  } });
  area.value = m.freeText;
  area.addEventListener("input", function(e){ m.freeText = e.target.value; });

  // The camera sits in the textarea's bottom-right corner.
  var field = el("div", { class: "quick-fill-field" }, [ area ]);
  if (m.scans.length < MAX_SCANS) {
    field.appendChild(photoPicker(m.scans.length ? "Scan another page" : "Scan a recipe", function(blob){
      m.scans.push({ blob: blob, preview: URL.createObjectURL(blob) });
      m.fillError = "";
      renderModalInPlace();
    }, function(msg){ m.fillError = msg; renderModalInPlace(); }, { size: SCAN_PHOTO, icon: CAMERA_SVG }));
  }
  box.appendChild(field);

  if (m.scans.length) box.appendChild(renderScans(m));

  if (m.fillError) box.appendChild(el("div", { class: "form-error", style: "margin:8px 0 0;", text: m.fillError }));
  if (m.filled && !m.fillError) box.appendChild(el("div", { class: "quick-fill-done", text: "Filled in below — check everything, then pick the phase yourself." }));

  box.appendChild(el("button", {
    class: "btn btn-sm", style: "margin-top:10px;",
    attrs: m.filling ? { type: "button", disabled: "" } : { type: "button" },
    text: m.filling ? "Sorting it out…" : "Fill in the form",
    on: { click: function(){ if (!m.filling) quickFill(m); } }
  }));
  return box;
}

// Thumbnails of the scanned pages (up to MAX_SCANS — a recipe spread over a
// few cookbook pages), each removable.
function renderScans(m) {
  var row = el("div", { class: "scan-row" });
  m.scans.forEach(function(scan, i){
    row.appendChild(el("div", { class: "scan-thumb" }, [
      el("img", { attrs: { src: scan.preview, alt: "Recipe page " + (i + 1) } }),
      el("button", { class: "scan-remove", attrs: { type: "button", "aria-label": "Remove page " + (i + 1) }, text: "✕", on: { click: function(){
        URL.revokeObjectURL(scan.preview);
        m.scans.splice(i, 1);
        renderModalInPlace();
      } } })
    ]));
  });
  return row;
}

export function quickFill(m) {
  var text = m.freeText.trim();
  if (!text && !m.scans.length) { m.fillError = "Write, dictate or scan the recipe first."; renderModalInPlace(); return; }
  m.fillError = "";
  m.filling = true;
  renderModalInPlace();

  Backend.structureRecipe(text, allTags(), m.scans.map(function(s){ return s.blob; })).then(function(res){
    // Overwrite with whatever came back, but never blank out a field the
    // model had nothing for. Tags are added, never removed; phases stay.
    if (res.title) m.title = res.title;
    if (res.ingredients && res.ingredients.length) m.ingredients = res.ingredients.join("\n");
    // The Edge Function answers with `steps`; an older deployment only with
    // `instructions` as numbered lines, which instructionSteps() takes apart.
    var steps = Array.isArray(res.steps) && res.steps.length ? res.steps : instructionSteps(res.instructions);
    if (steps.length) m.steps = steps.slice();
    if (res.prepMinutes) m.prepMinutes = String(res.prepMinutes);
    if (res.servings) m.servings = String(res.servings);
    (res.tags || []).forEach(function(t){ m.tags[t] = true; });
    m.filling = false;
    m.filled = true;
    renderModalInPlace();
  }).catch(function(err){
    m.filling = false;
    var code = err && err.code;
    m.fillError = code === "rate" ? "The free quota for today is used up. Try again later, or fill in the form by hand."
      : code === "busy" ? "Gemini is overloaded right now. Try again in a minute."
      : code === "large" ? "The photos are too large. Try fewer pages, or crop them closer to the recipe."
      : code === "missing" ? "Quick fill isn't set up yet: the structure-recipe function is missing in Supabase."
      : code === "denied" ? "Quick fill refused the request. Try signing out and in again."
      : "Couldn't sort this out right now. Fill in the form by hand, or try again in a moment.";
    renderModalInPlace();
  });
}

// The photo is held as a resized Blob on the draft and only uploaded when
// the recipe is saved, so abandoning the form leaves nothing behind.
// No heading: the "Add a photo" box, styled like the text fields around it,
// says enough on its own.
function renderPhotoField(m) {
  var field = el("div", { class: "field" });
  function setPhoto(blob) {
    if (m.photoPreview) URL.revokeObjectURL(m.photoPreview);
    m.photoBlob = blob;
    m.photoPreview = blob ? URL.createObjectURL(blob) : "";
    m.error = "";
    renderModalInPlace();
  }
  function fail(msg) { m.error = msg; renderModalInPlace(); }

  if (m.photoPreview) {
    field.appendChild(el("img", { class: "photo-preview", attrs: { src: m.photoPreview, alt: "Photo of the dish" } }));
    field.appendChild(el("div", { class: "photo-actions" }, [
      photoPicker("Change photo", setPhoto, fail),
      el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Remove", on: { click: function(){ setPhoto(null); } } })
    ]));
  } else {
    field.appendChild(photoPicker("Add a photo", setPhoto, fail, { look: "field", icon: CAMERA_SVG }));
  }
  return field;
}

export function submitAddRecipe(m) {
  var title = m.title.trim();
  var phases = m.phase ? recipePhases({ phases: [m.phase] }) : [];
  var tags = Object.keys(m.tags).filter(function(k){ return m.tags[k]; });
  var ingredients = m.ingredients.split("\n").map(function(s){ return s.trim(); }).filter(Boolean);

  if (!title) { m.error = "Please give the recipe a title."; renderModalInPlace(); return; }
  if (!phases.length) { m.error = "Pick the earliest phase it suits."; renderModalInPlace(); return; }
  if (!tags.length) { m.error = "Pick or add at least one tag."; renderModalInPlace(); return; }
  if (!ingredients.length) { m.error = "List at least one ingredient."; renderModalInPlace(); return; }

  m.error = "";
  m.saving = true;
  renderModalInPlace();
  var data = {
    title: title,
    phases: phases,
    tags: tags,
    ingredients: ingredients,
    instructions: m.steps ? joinSteps(m.steps) : (m.instructions || "").trim(),
    prepMinutes: m.prepMinutes ? Number(m.prepMinutes) : null,
    servings: Math.max(1, Math.min(50, Math.round(Number(m.servings)) || 2))
  };
  function failed() {
    m.saving = false;
    m.error = "Couldn't save — check your connection and try again.";
    renderModalInPlace();
  }

  if (m.editId) {
    Backend.updateRecipe(m.editId, data).then(function(){ openDetail(m.editId); }).catch(failed);
    return;
  }

  data.addedBy = state.uid;
  data.addedByName = (state.myProfile && state.myProfile.name) || "Someone";
  data.createdAt = Date.now();
  var upload = m.photoBlob ? Backend.uploadPhoto(state.uid, m.photoBlob) : Promise.resolve(null);
  upload.then(function(photoPath){
    data.photoPath = photoPath;
    return Backend.addRecipe(data);
  }).then(function(){
    if (m.photoPreview) URL.revokeObjectURL(m.photoPreview);
    m.scans.forEach(function(scan){ URL.revokeObjectURL(scan.preview); });
    closeModal();
  }).catch(failed);
}
