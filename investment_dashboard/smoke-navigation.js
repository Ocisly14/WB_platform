// Navigate through the same visible controls used by a Dashboard reader.
export function navigatorFor(p) {
  const modules = {
    intelligence: ['events', 'news', 'inbox'],
    research: ['reports', 'archive', 'thesis', 'jobs'],
    following: ['interests', 'discover', 'watching'],
    calendar: ['calendar', 'agenda'],
    settings: ['settings', 'market', 'automation', 'notifications', 'telegram'],
  }
  return async (route) => {
    if (route === 'chat') {
      if (!(await p.locator('aside').isVisible()))
        await p.locator('header [data-act=panel]').click()
      await p.locator('#bar [data-act=expand]').click()
      return
    }
    const group = Object.keys(modules).find((key) =>
      modules[key].includes(route),
    )
    await p.locator('nav [data-id="' + (group || route) + '"]').click()
    if (group) await p.locator('#subnav [data-id="' + route + '"]').click()
  }
}
