const svgNamespace = 'http://www.w3.org/2000/svg'

// The curl silhouettes and the back below each tail are traced in the source image's pixel coordinates.
const tails = [
  {
    name: 'center',
    x: 1059,
    y: 324,
    width: 96,
    height: 101,
    pivot: [1108, 405],
    angle: 6,
    outline: 'M1098 395 C1107 392 1110 382 1104 375 C1100 371 1096 372 1093 376 C1091 379 1092 382 1095 384 C1087 386 1080 383 1076 377 C1071 370 1074 359 1079 353 C1087 342 1099 336 1109 338 C1118 338 1127 345 1132 351 C1139 359 1143 371 1140 382 C1138 392 1131 405 1124 408 C1121 410 1119 411 1116 411 C1111 404 1106 400 1098 395Z',
    sky: 'M1059 324 H1155 V405 L1143 420 H1124 C1119 408 1109 398 1098 395 C1084 389 1072 388 1059 383Z'
  },
  {
    name: 'rear',
    x: 1183,
    y: 428,
    width: 44,
    height: 47,
    pivot: [1205, 460],
    angle: 10,
    outline: 'M1191 456 C1189 451 1188 446 1191 441 C1194 437 1199 435 1204 436 C1208 436 1211 440 1214 443 C1217 447 1217 452 1214 456 C1212 462 1209 465 1207 465 C1204 461 1199 459 1191 456Z M1202 452 C1201 453 1201 455 1202 456 C1203 455 1204 454 1202 452Z',
    sky: 'M1183 428 H1227 V475 H1211 C1209 466 1206 462 1199 460 C1193 457 1189 456 1183 453Z'
  }
]

function cropContext({ x, y, width, height }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.translate(-x, -y)
  return context
}

// Interpolate the narrow area behind the old curl from the nearest unchanged
// pixels in each direction. The stationary patch never covers the rest of the plate.
function fillSilhouette(source, cover) {
  const { width, height, data } = source
  const original = new Uint8ClampedArray(data)
  const filled = new Float32Array(data)
  const region = []
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]]

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = 4 * (y * width + x)
      const opacity = cover[offset + 3]
      data[offset + 3] = opacity
      if (!opacity) {
        continue
      }

      region.push(offset)
      const rgb = [0, 0, 0]
      let totalWeight = 0
      for (const [dx, dy] of directions) {
        let column = x + dx
        let row = y + dy
        while (column >= 0 && row >= 0 && column < width && row < height) {
          const pixel = 4 * (row * width + column)
          if (cover[pixel + 3] === 0) {
            const distance = Math.abs(column - x) + Math.abs(row - y)
            const weight = 1 / distance
            for (let channel = 0; channel < rgb.length; channel++) {
              rgb[channel] += original[pixel + channel] * weight
            }

            totalWeight += weight
            break
          }

          column += dx
          row += dy
        }
      }

      for (let channel = 0; channel < rgb.length; channel++) {
        filled[offset + channel] = rgb[channel] / totalWeight
      }
    }
  }

  // Smooth the interpolated colours across the curl without changing its perimeter.
  const rowLength = width * 4
  for (let pass = 0; pass < 90; pass++) {
    for (const offset of region) {
      for (let channel = 0; channel < 3; channel++) {
        const index = offset + channel
        filled[index] = (filled[index - 4] + filled[index + 4]
          + filled[index - rowLength] + filled[index + rowLength]) / 4
      }
    }
  }

  for (const offset of region) {
    for (let channel = 0; channel < 3; channel++) {
      data[offset + channel] = filled[offset + channel]
    }
  }
}

function layer(context, tail, className) {
  const image = document.createElementNS(svgNamespace, 'image')
  image.setAttribute('href', context.canvas.toDataURL())
  image.setAttribute('x', tail.x)
  image.setAttribute('y', tail.y)
  image.setAttribute('width', tail.width)
  image.setAttribute('height', tail.height)
  image.setAttribute('class', className)
  return image
}

export function createTailLayers(scene, art) {
  const overlays = tails.map(tail => {
    const { name, x, y, width, height, pivot, angle } = tail
    const outline = new Path2D(tail.outline)
    const sky = new Path2D(tail.sky)
    const cover = cropContext(tail)
    cover.clip(sky)
    cover.fill(outline, 'evenodd')
    cover.lineJoin = 'round'
    cover.lineWidth = 3.2
    cover.stroke(outline)

    const background = cropContext(tail)
    background.drawImage(art, 0, 0)
    const pixels = background.getImageData(0, 0, width, height)
    fillSilhouette(pixels, cover.getImageData(0, 0, width, height).data)
    background.putImageData(pixels, 0, 0)

    const fur = cropContext(tail)
    fur.clip(outline, 'evenodd')
    fur.drawImage(art, 0, 0)

    const overlay = document.createElementNS(svgNamespace, 'svg')
    overlay.classList.add('pack-tail')
    overlay.dataset.dog = name
    overlay.setAttribute('viewBox', `${x} ${y} ${width} ${height}`)
    overlay.style.left = `${100 * x / art.naturalWidth}%`
    overlay.style.top = `${100 * y / art.naturalHeight}%`
    overlay.style.width = `${100 * width / art.naturalWidth}%`
    overlay.style.height = `${100 * height / art.naturalHeight}%`
    overlay.style.setProperty('--tail-angle', `${angle}deg`)
    overlay.style.setProperty('--tail-root', `${100 * (pivot[0] - x) / width}% ${100 * (pivot[1] - y) / height}%`)

    const clip = document.createElementNS(svgNamespace, 'clipPath')
    clip.id = `pack-tail-sky-${name}`
    const edge = document.createElementNS(svgNamespace, 'path')
    edge.setAttribute('d', tail.sky)
    clip.append(edge)
    const motion = document.createElementNS(svgNamespace, 'g')
    motion.setAttribute('clip-path', `url(#${clip.id})`)
    motion.append(
      layer(background, tail, 'pack-tail-background'),
      layer(fur, tail, 'pack-tail-fur')
    )

    overlay.append(clip, motion)
    return overlay
  })

  scene.append(...overlays)
  return overlays
}
