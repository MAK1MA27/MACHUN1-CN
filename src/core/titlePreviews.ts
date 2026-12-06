import { TITLE_PLATES, type TitlePlate } from "./titleProgress";

// Image titles in the LXNS trophy list for version 24000, in TITLE_PLATES order.
// https://maimai.lxns.net/api/v0/chunithm/trophy/list?version=24000
const previewIds = new Map<string, readonly [number, number, number]>([
  ["ORIGIN", [8754, 8755, 8756]],
  ["ORIGIN PLUS", [8757, 8758, 8759]],
  ["AIR", [8760, 8761, 8762]],
  ["AIR PLUS", [8763, 8764, 8765]],
  ["STAR", [8766, 8767, 8768]],
  ["STAR PLUS", [8769, 8770, 8771]],
  ["AMAZON", [8772, 8773, 8774]],
  ["AMAZON PLUS", [8775, 8776, 8777]],
  ["CRYSTAL", [8778, 8779, 8780]],
  ["CRYSTAL PLUS", [8781, 8782, 8783]],
  ["PARADISE", [8784, 8785, 8786]],
  ["PARADISE LOST", [8787, 8788, 8789]],
  ["NEW", [8790, 8791, 8792]],
  ["NEW PLUS", [8793, 8794, 8795]],
  ["SUN", [8796, 8797, 8798]],
  ["SUN PLUS", [8799, 8800, 8801]],
  ["LUMINOUS", [8802, 8803, 8804]],
  ["LUMINOUS PLUS", [8805, 8806, 8807]],
  ["VERSE", [9705, 9706, 9707]],
]);

export function getOfficialTitlePreview(version: string, plate: TitlePlate): { name: string; url: string } | undefined {
  const titleVersion = version === "CHUNITHM" ? "ORIGIN" : version === "PLUS" ? "ORIGIN PLUS" : version;
  const id = previewIds.get(titleVersion)?.[TITLE_PLATES.indexOf(plate)];
  if (id === undefined) return undefined;

  return {
    name: `${plate[0]}${plate.slice(1).toLowerCase()} of ${titleVersion}`,
    url: `https://assets2.lxns.net/chunithm/trophy/${id}.png`,
  };
}
