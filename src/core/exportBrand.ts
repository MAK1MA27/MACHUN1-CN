import { CATALOG_DISPLAY_NAME } from './catalog';

export function drawExportBrand(context: CanvasRenderingContext2D, x: number, y: number, height: number): number {
  context.save();
  context.textAlign = 'left';
  context.fillStyle = '#475569';
  context.font = `800 ${Math.round(height * 0.22)}px Inter, sans-serif`;
  const labelWidth = context.measureText('CHUNITHM').width;
  context.fillText('CHUNITHM', x, y + height * 0.36);
  context.fillStyle = '#4338ca';
  context.font = `900 ${Math.round(height * 0.30)}px "Noto Sans SC", "PingFang SC", sans-serif`;
  const titleWidth = context.measureText(CATALOG_DISPLAY_NAME).width;
  context.fillText(CATALOG_DISPLAY_NAME, x, y + height * 0.82);
  context.restore();
  return Math.max(labelWidth, titleWidth);
}
