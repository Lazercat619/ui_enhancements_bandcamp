// Links to releases and artists, for the hub's list pages (cached_lists, collection_cache).

// The address if it's a web address, else "": only those become links.
function webUrl(saved) {
  try {
    const url = new URL(saved);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

// An artist's or label's discography: <their site>/music.
function discographyUrl(saved) {
  const url = webUrl(saved);
  return url ? `${new URL(url).origin}/music` : "";
}

// A link opening in a new tab, or plain text when there's no address.
function linkOrText(text, url, className) {
  const element = document.createElement(url ? "a" : "span");
  element.className = className;
  if (url) {
    element.href = url;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
  }
  element.textContent = text;
  return element;
}
