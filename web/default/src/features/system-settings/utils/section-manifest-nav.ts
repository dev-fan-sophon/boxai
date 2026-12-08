import type { TFunction } from 'i18next'

export type SectionNavMeta<TSectionId extends string = string> = {
  readonly id: TSectionId
  readonly titleKey: string
}

export function buildSectionNavItems<TSectionId extends string>(
  sections: readonly SectionNavMeta<TSectionId>[],
  basePath: string,
  t: TFunction,
  urlStyle: 'query' | 'path' = 'path'
) {
  return sections.map((section) => ({
    title: t(section.titleKey),
    url:
      urlStyle === 'path'
        ? `${basePath}/${section.id}`
        : `${basePath}?section=${section.id}`,
  }))
}
