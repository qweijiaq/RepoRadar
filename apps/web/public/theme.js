;(function () {
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

  function stored() {
    try {
      var value = localStorage.getItem('radar-theme')
      return value === 'light' || value === 'dark' ? value : 'auto'
    } catch {
      return 'auto'
    }
  }

  function resolve(mode) {
    if (mode === 'light' || mode === 'dark') return mode
    return media && media.matches ? 'dark' : 'light'
  }

  function apply() {
    var mode = stored()
    document.documentElement.dataset.theme = resolve(mode)
    document.documentElement.dataset.themeMode = mode
  }

  apply()

  if (media) {
    var onChange = function () {
      if (stored() === 'auto') apply()
    }
    if (media.addEventListener) media.addEventListener('change', onChange)
    else if (media.addListener) media.addListener(onChange)
  }
})()
