export type GenderLabel = 'male' | 'female' | 'unknown'
type Estimate = { age: number | null; gender: GenderLabel; genderScore: number }

export async function estimateFromWebcam(): Promise<{ ageAdultHeuristic: boolean; gender: GenderLabel }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } })
  const video = document.createElement('video')
  video.muted = true; video.playsInline = true; video.srcObject = stream
  const worker = new Worker(new URL('./ai-estimator.worker.ts', import.meta.url), { type: 'module' })
  try {
    await video.play()
    await new Promise<void>((resolve) => { if (video.readyState >= 2) resolve(); else video.onloadeddata = () => resolve() })
    const estimates: Estimate[] = []
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((resolve) => window.setTimeout(resolve, 350))
      const bitmap = await createImageBitmap(video)
      const result = await new Promise<Estimate>((resolve, reject) => {
        const id = i
        const handler = (event: MessageEvent<Estimate & { id: number; error?: string }>) => {
          if (event.data.id !== id) return
          worker.removeEventListener('message', handler)
          if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data)
        }
        worker.addEventListener('message', handler)
        worker.postMessage({ id, bitmap }, [bitmap])
      })
      estimates.push(result)
    }
    const adults = estimates.filter((item) => item.age !== null && item.age >= 18).length
    const genders = estimates.filter((item) => item.genderScore >= 0.6 && item.gender !== 'unknown')
    const tally = genders.reduce<Record<string, number>>((counts, item) => ({ ...counts, [item.gender]: (counts[item.gender] ?? 0) + 1 }), {})
    const gender = (tally.male ?? 0) > (tally.female ?? 0) ? 'male' : (tally.female ?? 0) > (tally.male ?? 0) ? 'female' : 'unknown'
    return { ageAdultHeuristic: adults >= 2, gender }
  } finally {
    stream.getTracks().forEach((track) => track.stop())
    video.srcObject = null
    worker.terminate()
  }
}
