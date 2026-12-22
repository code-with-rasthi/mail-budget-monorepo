type Report = (field: string, message: string) => void;
const devices = ['desktop', 'tablet', 'mobile'];
const slots = ['left', 'right', 'third', 'fourth'];

export function checkColumnLayout(props: Record<string, unknown>, report: Report, hasSlots = false) {
  const layout = props.columnLayout;
  let count = 2;
  if (layout !== undefined) {
    if (!layout || typeof layout !== 'object' || Array.isArray(layout)) {
      report('columnLayout', 'Column layout must be an object');
      return;
    }
    const entries = layout as Record<string, unknown>;
    if (Array.isArray(entries.desktop)) count = entries.desktop.length;
    for (const [device, widths] of Object.entries(entries)) {
      const max = hasSlots && device !== 'desktop' ? count : 4;
      if (!devices.includes(device) || !Array.isArray(widths) || widths.length < 1 || widths.length > max ||
        widths.some((width) => typeof width !== 'number' || !Number.isFinite(width) || width < 1 || width > 100) ||
        Math.abs(widths.reduce((total: number, width: number) => total + width, 0) - 100) > 0.000001) {
        report('columnLayout.' + device, 'Column widths must add up to 100%');
      }
    }
  }
  if (!hasSlots) return;
  slots.forEach((slot, index) => {
    if (index < count && !Array.isArray(props[slot])) report(slot, 'Add a slot for this column');
    if (index >= count && Array.isArray(props[slot]) && props[slot].length)
      report(slot, 'Move the content into a visible column');
  });
}
