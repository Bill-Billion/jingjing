import {rowsOf, type BusinessData} from '@/api/modules/business'
import {uuid} from './model'

export function guardianPreviewAllowed(page: BusinessData, listing: string, rule: unknown) {
  return uuid(listing) && uuid(rule) && page.rule_id === rule &&
    page.real_purchases_enabled === false &&
    rowsOf(page).some(row => row.listing_id === listing && row.preview_only === true)
}

export function guardianCatalogueMessage(code: string | undefined) {
  switch (code) {
    case 'MINOR_OPERATION_RESTRICTED':
    case 'MINOR_CONTENT_POOL_NOT_ENABLED':
    case 'GUARDIAN_LINK_NOT_ACTIVE':
    case 'GUARDIAN_USAGE_SESSION_REQUIRED':
    case 'GUARDIAN_DISABLED':
    case 'MINOR_NIGHT_RESTRICTED':
    case 'UNDER_14_PROCESSING_DISABLED':
      return '当前账号暂不能浏览此公开目录。可在监护管理中核对关系和适龄内容。'
    default:
      return ''
  }
}
