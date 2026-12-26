import AppKit

let image = NSImage(size: NSSize(width: 1024, height: 1024))
image.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext
func color(_ hex: Int) -> NSColor {
  NSColor(
    srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255,
    blue: CGFloat(hex & 255) / 255, alpha: 1)
}
func rect(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ r: Int) -> NSBezierPath {
  NSBezierPath(
    roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: CGFloat(r), yRadius: CGFloat(r))
}
func fill(_ p: NSBezierPath, _ hex: Int) {
  color(hex).setFill()
  p.fill()
}
func gradient(_ path: NSBezierPath, _ top: Int, _ bottom: Int) {
  NSGradient(starting: color(bottom), ending: color(top))!.draw(in: path, angle: 90)
}
ctx.saveGState()
ctx.setShadow(
  offset: CGSize(width: 0, height: -10), blur: 20,
  color: NSColor.black.withAlphaComponent(0.20).cgColor)
let tile = rect(100, 100, 824, 824, 185)
fill(tile, 0x2363f4)
ctx.restoreGState()
gradient(tile, 0x559cff, 0x1644da)
tile.lineWidth = 4
NSColor.white.withAlphaComponent(0.2).setStroke()
tile.stroke()
let folder = NSBezierPath()
folder.move(to: NSPoint(x: 210, y: 600))
folder.line(to: NSPoint(x: 210, y: 674))
folder.curve(
  to: NSPoint(x: 276, y: 740), controlPoint1: NSPoint(x: 210, y: 714),
  controlPoint2: NSPoint(x: 236, y: 740))
folder.line(to: NSPoint(x: 393, y: 740))
folder.curve(
  to: NSPoint(x: 524, y: 670), controlPoint1: NSPoint(x: 463, y: 740),
  controlPoint2: NSPoint(x: 460, y: 670))
folder.line(to: NSPoint(x: 747, y: 670))
folder.curve(
  to: NSPoint(x: 814, y: 603), controlPoint1: NSPoint(x: 790, y: 670),
  controlPoint2: NSPoint(x: 814, y: 647))
folder.line(to: NSPoint(x: 814, y: 350))
folder.line(to: NSPoint(x: 210, y: 350))
folder.close()
gradient(folder, 0xd1edff, 0x669ffc)
fill(rect(240, 416, 544, 202, 48), 0x3577f2)
ctx.saveGState()
ctx.setShadow(
  offset: CGSize(width: 0, height: -16), blur: 22,
  color: color(0x003595).withAlphaComponent(0.34).cgColor)
gradient(rect(201, 268, 622, 309, 68), 0xffffff, 0xe3f1ff)
ctx.restoreGState()
for x in [316, 456, 596] {
  fill(rect(x, 459, 108, 46, 22), 0x447eed)
  fill(rect(x, 352, 108, 46, 22), x == 456 ? 0x2353d7 : 0xb7d2ff)
}
image.unlockFocus()
let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
try bitmap.representation(using: .png, properties: [:])!.write(
  to: URL(fileURLWithPath: CommandLine.arguments[1]))
