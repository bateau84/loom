// For the real-browser qualifier scripts (`tests/*-browser/qualify.ts`): the rail's directory groups start closed (DS-004 "Directory disclosures"), so a rail link
// is not visible, and cannot be clicked, until its group's button has been used. Opening a group is the reader's own action: a real click on the group's button.

/** Uses every closed group button of the rail, one real click each, so that every rail link is visible. A page whose rail is collapsed (narrow) is left to the caller, as before. */
export async function openRailGroups(page: any): Promise<void> {
  const closed = page.locator("#sessions button.group[aria-expanded=false]")
  for (let guard = 0; guard < 64 && await closed.count() > 0; guard++) await closed.first().click()
}

/** Clicks a rail element after opening the rail's groups. */
export async function clickRail(page: any, selector: string): Promise<void> {
  await openRailGroups(page)
  await page.click(selector)
}
