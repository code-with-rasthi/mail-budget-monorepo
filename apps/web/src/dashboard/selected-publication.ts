const SELECTED_KEY = "mb:selected-publication";

export function readSelectedPublication() {
  try {
    return window.localStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

export function rememberSelectedPublication(publicationId: string) {
  try {
    window.localStorage.setItem(SELECTED_KEY, publicationId);
    return true;
  } catch {
    return false;
  }
}
