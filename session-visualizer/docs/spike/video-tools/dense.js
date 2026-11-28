ObjC.import('AppKit'); ObjC.import('CoreMedia'); ObjC.import('AVFoundation')
const cls = name => $.NSClassFromString(name)
function run(argv) {
  const [path, out, start, end, step, size, cx, cy, cw, ch] = argv
  const asset = cls('AVURLAsset').URLAssetWithURLOptions($.NSURL.fileURLWithPath(path), $())
  const dur = $.CMTimeGetSeconds(asset.duration)
  const gen = cls('AVAssetImageGenerator').assetImageGeneratorWithAsset(asset)
  gen.requestedTimeToleranceBefore = $.kCMTimeZero
  gen.requestedTimeToleranceAfter = $.kCMTimeZero
  gen.maximumSize = $.CGSizeMake(+size, +size)
  let i = 0
  for (let t = +start; t <= Math.min(+end, dur); t += +step, i++) {
    const full = gen.copyCGImageAtTimeActualTimeError($.CMTimeMakeWithSeconds(t, 600), null, null)
    if (!full) continue
    const cg = $.CGImageCreateWithImageInRect(full, $.CGRectMake(+cx, +cy, +cw, +ch))
    const rep = $.NSBitmapImageRep.alloc.initWithCGImage(cg)
    const data = rep.TIFFRepresentationUsingCompressionFactor(1, 0)
    data.writeToFileAtomically(out + '/d' + String(i).padStart(4, '0') + '.tif', true)
  }
  return 'done ' + i
}
