// An X at the right end of the toolkit's search fields that clears them, as in Bandcamp's own
// search field. Firefox draws no clear button in search inputs, and Chrome's is hidden
// (search-clear.css), so both browsers look alike. Defines globalThis.SearchClear.
(() => {
  if (globalThis.SearchClear) return;

  // Returns a new element holding the input and its button, for the caller to place.
  function wrap(input) {
    const box = document.createElement("span");
    box.className = "bct-clear";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bct-clear-x";
    button.setAttribute("aria-label", "Clear search");
    button.textContent = "✕";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      input.value = "";
      // The field's own listener does the filtering, as after deleting the text by hand.
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
    box.append(input, button);
    return box;
  }

  globalThis.SearchClear = { wrap };
})();
