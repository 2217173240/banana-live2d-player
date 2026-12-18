/**
 * Cheek and chin offsets in the frame of the painted eye line. One unit = the eye span.
 * The shell stays defined beyond the tip of the chin, where a profile traced from
 * alpha is only a pixel wide. This keeps the last row of triangles from folding.
 */
export interface FaceShell {
  faceDepth: number;
  turn: number;
  neck: number;
  neckUp: number;
  neckDown: number;
}

function smooth(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

export class FaceProjection {
  private yaw = 0;
  private up = 0;
  private down = 0;
  private tilt = 0;
  private sinTurn = 0;
  private flatten = 0;
  private nose = 0;
  private carry = 0;
  du = 0;
  dv = 0;
  crown = 0;

  /** Pose constants shared by the face, face overlays and far-eye clearance. */
  prepare(s: FaceShell, yaw: number, pitch: number, tilt: number): void {
    this.yaw = Math.max(-1, Math.min(1, yaw));
    this.up = Math.max(0, Math.min(1, pitch));
    this.down = Math.max(0, Math.min(1, -pitch));
    this.tilt = tilt;
    this.sinTurn = Math.sin(this.yaw * s.turn);
    this.flatten = 1 - Math.cos(this.yaw * s.turn);
    this.nose = s.faceDepth * this.sinTurn;
    this.carry = this.yaw * (s.neck + s.neckUp * this.up + s.neckDown * this.down);
  }

  offset(u: number, v: number): void {
    const { yaw, up, down } = this;
    const jaw = smooth((v - 0.16) / 0.7);
    const cheek = smooth((v + 0.08) / 0.6);
    this.crown = smooth((-v - 0.28) / 1.35);
    // A rounded cross-section with bounded slope at the temples. The forward
    // offset at the chin follows the jaw, independent of the width of a row.
    const side = (u * u) / (1 + 0.8 * u * u);
    const depth = this.nose * (1 - 1.345 * side) - this.sinTurn * this.crown * 0.09;
    const squeeze = this.flatten * (0.62 + 0.16 * this.crown);
    this.du =
      depth +
      this.carry -
      u * squeeze +
      u * (up * (0.036 + 0.075 * cheek) - 0.035 * down * cheek) +
      yaw * (0.053 * jaw + 0.013 * cheek * side - 0.022 * down);
    // The chin tucks in on a bow and rounds into the cheek on an upward diagonal.
    this.dv =
      u * this.tilt * (1 - jaw * 0.65) +
      down * (0.225 - 0.155 * jaw - 0.08 * side) -
      up * (0.205 - 0.196 * jaw + 0.045 * yaw * yaw * jaw - 0.09 * side - 0.062 * side * cheek) +
      yaw * yaw * (0.052 * side * cheek - 0.025 * jaw);
    // Round the near cheek between the ear and the chin, with a broad falloff
    // so an uninterrupted contour survives the combined turn and bow.
    const near = u + 0.31 * Math.sign(yaw);
    const rounded = smooth((v - 0.196) / 0.41) / (1 + 13 * near * near);
    const weight = yaw * yaw * (1 + 0.58 * down * (1 - yaw * yaw));
    this.dv +=
      weight *
      (0.022 + 0.023 * down - 0.005 * up) *
      rounded *
      (1 - 0.47 * smooth((v - 0.68) / 0.145));
  }
}
