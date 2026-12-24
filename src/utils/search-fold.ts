/**
 * Text as a search compares it: case, Unicode form and the accents on Latin
 * letters folded away, so "cafe" finds "Café" (macOS hands names over
 * decomposed, a typed query arrives composed). Marks on other scripts stay:
 * が is not か.
 */
export function searchFold(text: string): string {
  // Plain ASCII (most file names and labels): `toLowerCase()` alone is
  // already NFD/NFC-normalised with no Latin accents to strip, and skips
  // two Unicode normalisations plus a regex scan per item (tens of ms on a
  // 50,000-item index).
  let ascii = true;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) {
      ascii = false;
      break;
    }
  }
  if (ascii) return text.toLowerCase();
  return text
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase();
}
