/**
 * Bring the section editor into view while keeping the video on screen: scroll so the
 * editor sits just below the (sticky) video instead of pushing the video off the top.
 */
export function scrollEditorBelowVideo(editor: HTMLElement, videoSelector: string): void {
  window.requestAnimationFrame(() => {
    const video = document.querySelector(videoSelector) as HTMLElement | null
    const vh = video ? video.getBoundingClientRect().height : 0
    // Scroll down (never up past the video) so the editor starts just under the pinned video.
    const top = editor.getBoundingClientRect().top + window.scrollY - vh - 8
    if (top > window.scrollY) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  })
}
