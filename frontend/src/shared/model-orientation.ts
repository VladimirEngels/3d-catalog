const axes = {
  "+X": [1, 0, 0], "-X": [-1, 0, 0], "+Y": [0, 1, 0], "-Y": [0, -1, 0], "+Z": [0, 0, 1], "-Z": [0, 0, -1],
} as const;

export type Axis = keyof typeof axes;
export const defaultOrientation = "+Y:+Z";

export function axis(value: unknown): Axis | undefined {
  if (typeof value !== "string") return;
  const name = value.trim().toUpperCase().replace(/^([XYZ])$/, "+$1");
  if (Object.hasOwn(axes, name)) return name as Axis;
}

function negate([x, y, z]: readonly number[]) { return [-x, -y, -z]; }
function cross([x, y, z]: readonly number[], [a, b, c]: readonly number[]) {
  return [y * c - z * b, z * a - x * c, x * b - y * a];
}

export function modelBasis(orientation = defaultOrientation, direction = 1) {
  const [upName, frontName] = orientation.split(":").map(axis);
  const valid = upName && frontName && upName[1] !== frontName[1];
  const up = axes[valid ? upName : "+Y"];
  const front = axes[valid ? frontName : "+Z"].map(value => value * direction);
  return { up, front, right: cross(up, front) };
}

export function presentationView(orientation?: string, direction?: number) {
  const { up, front, right } = modelBasis(orientation, direction);
  return {
    up,
    camera: front.map((value, i) => value + 0.45 * up[i] + 0.7 * right[i]),
    light: front.map((value, i) => 1.5 * value + 2 * up[i] + right[i]),
  };
}

export function comparisonViews(orientation?: string, direction?: number) {
  const { up, front, right } = modelBasis(orientation, direction);
  const world = [axes["+Z"], axes["-Z"], axes["-X"], axes["+X"], axes["+Y"], axes["-Y"]];
  return [front, negate(front), negate(right), right, up, negate(up)].map((normal, slot) => {
    const index = world.findIndex(ray => ray.every((value, i) => value === normal[i]));
    const sourceUp = index < 4 ? axes["+Y"] : axes["-Z"];
    const targetUp = slot < 4 ? up : negate(front);
    const dot = targetUp.reduce((sum, value, i) => sum + value * sourceUp[i], 0);
    const sourceRight = cross(sourceUp, normal);
    const angle = dot === 1 ? 0 : dot === -1 ? 180 : targetUp.some((value, i) => value * sourceRight[i] > 0) ? 270 : 90;
    return { index, angle };
  });
}
