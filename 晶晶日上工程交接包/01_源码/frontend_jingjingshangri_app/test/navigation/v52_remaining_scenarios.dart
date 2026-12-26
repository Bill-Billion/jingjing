// Isolated fixture payloads for the original V5 page coverage matrix.
// These are never product data or an authorization to perform a business write.
import 'package:jingjingshangri_app/engagement/community_support.dart'
    show communityDigest;
import '../account/fake_account_api.dart';
import '../account/personal_business_fixtures.dart';
import '../artists/artist_contract_test.dart' show freeRecord;
import '../licensing/license_fixtures.dart';
import '../discovery/public_discovery_test.dart' show cities;
import '../navigation/discovery_entries_test.dart' as discovery;
import '../plaza/plaza_data_test.dart' show plazaArtist, plazaNotice;
import '../notices/notices_test.dart' as notices;
import '../auditions/auditions_fixtures.dart' as audition;
import '../artists/artists_fixtures.dart' as artists;
import '../trade/trade_fixtures.dart' as trade;
import '../stock/stock_test.dart' as stock;
import '../gigs/gig_conversation_test.dart' as conversation;
import '../gigs/gig_fixtures.dart' as gigs;
import '../finance/finance_fixtures.dart' as finance;
import '../wallet/wallet_fixtures.dart';
import '../redemption/redemption_independent_read_test.dart' show grant;
import '../cocreation/creation_options_test.dart' show creationRule;
import '../production/production_fixtures.dart' as production;
import '../support/invoices_test.dart' show eligibilityFixture;
import 'v52_current_shell_visual_test.dart' show visualAdapter;

const _ready = '2099-01-01T00:00:00Z';
const _early = '2026-01-01T00:00:00Z';
FakeAccountAdapter _search() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/discovery/cities')) return envelope(cities());
      if (r.path.endsWith('/discovery/search')) {
        return envelope({
          'kind': 'ARTIST',
          'city': null,
          'q': null,
          'items': [plazaArtist()],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _buyers() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/engagement/buyers') {
        return envelope(discovery.buyers());
      }
      if (r.path == '/api/v1/notices/catalog') {
        return envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _audition({String? status, bool offer = false}) =>
    artists.artistAdapter(override: (r) {
      if (r.path == '/api/v1/auditions/catalog') {
        return envelope({
          'items': [audition.auditionPublic()],
          'next_cursor': null
        });
      }
      if (r.path.endsWith('/records/${audition.auditionId}')) {
        final b = audition.auditionBooking(status: status ?? 'DELIVERED');
        if (status == 'REFUND_REQUIRED' || status == 'REFUNDED') {
          b['refund_is_verified'] = status == 'REFUNDED';
          b['data']['refund_minor'] = 2901;
        }
        return envelope(b);
      }
      if (r.path.endsWith('/supplements')) {
        return envelope({'booking_id': audition.auditionId, 'items': []});
      }
      if (r.path == '/api/v1/auditions/records') {
        return envelope({'items': [], 'next_cursor': null});
      }
      if (r.path.endsWith('/people/${artists.personKey}') && offer) {
        return envelope(artists.detailData()..['halo_level'] = 2);
      }
      if (r.path == '/api/v1/auditions/offer-options') {
        return envelope({
          'items': r.queryParameters['kind'] == 'RULE'
              ? [
                  {
                    'id': artists.specKey,
                    'person_id': artists.personKey,
                    'version': '测试1',
                    'terms': {'version': '测试1', 'terms': '交通已包含，具体取样约定'}
                  }
                ]
              : [
                  {
                    'id': artists.recordKey,
                    'person_id': artists.personKey,
                    'avatar_id': artists.avatarKey,
                    'avatar_name': '本人形象',
                    'public_consent_id': artists.recordKey,
                    'valid_until': _ready
                  }
                ],
          'next_cursor': null
        });
      }
      return null;
    });
FakeAccountAdapter _reviews() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/trade/records') {
        final o = trade.tradeData('ORDER', status: 'PAID');
        o['data']['financial'] = {
          'received_minor': 128001,
          'refunded_minor': 0,
          'net_minor': 128001
        };
        o['data']['quote']['customization'] = {
          'request_id': personId,
          'submission_id': invitationId,
          'content_sha256': 'a' * 64
        };
        return envelope({
          'items': [o],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
Map<String, dynamic> _ownNotice() => {
      ...notices.noticeRecord(status: 'PUBLISHED'),
      'id': notices.noticeId,
      'kind': 'NOTICE',
      'data': {
        'notice': notices.noticeData('DRAMA'),
        'rule_id': notices.noticeId
      },
    };
FakeAccountAdapter _notices() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/artists/people') {
        return envelope({
          'items': [artists.personData()],
          'next_cursor': null
        });
      }
      if (r.path.endsWith('/notices/rules')) {
        return envelope({
          'items': [
            {
              'id': notices.noticeId,
              'content_sha256': 'a' * 64,
              'rule': {
                'version': '已审测试规则',
                'terms': '测试规则',
                'submission_days': 30,
                'minimum_levels': {
                  'EVENT': 3,
                  'COMMERCIAL': 1,
                  'RECRUITMENT': 1,
                  'OFFICIAL': null
                }
              }
            }
          ],
          'next_cursor': null
        });
      }
      if (r.path.endsWith('/catalog/${notices.noticeId}')) {
        return envelope(plazaNotice());
      }
      if (r.path.endsWith('/notices/records')) {
        return envelope({
          'items': [
            r.queryParameters['kind'] == 'NOTICE'
                ? _ownNotice()
                : notices.noticeRecord()
          ],
          'next_cursor': null
        });
      }
      if (r.path.endsWith('/submission-options')) {
        return envelope({
          'notice_id': notices.noticeId,
          'rule_id': notices.noticeId,
          'items': [],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _entitlements() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/cocreation/benefits')) {
        return envelope({'items': []});
      }
      if (r.path.endsWith('/wallet/summary')) return envelope(walletSummary());
      if (r.path == '/api/v1/redemption/grants') {
        return envelope({
          'items': [grant()]
        });
      }
      if (r.path.endsWith('/redemption/grants/$invitationId')) {
        return envelope(grant());
      }
      if (r.path == '/api/v1/redemption/catalog') {
        final data = grant()['data']['template'];
        return envelope({
          'items': [
            {
              'id': invitationId,
              'remaining': 3,
              'template_sha256': communityDigest(data),
              'template': data
            }
          ]
        });
      }
      if (r.path.endsWith('/redemption/pools/$invitationId')) {
        return envelope({
          'id': invitationId,
          'object_version': 1,
          'current_status': 'PUBLISHED',
          'rules_sha256': 'a' * 64,
          'starts_at': _early,
          'ends_at': _ready,
          'terms': '原活动规则与兑现说明（隔离测试）',
          'config': {
            'version': '本期晶钻活动',
            'single_points': 10,
            'ten_points': 100
          },
          'distribution': {
            'prizes': [
              {
                'kind': 'NONE',
                'single_probability': 1,
                'tenth_probability': 1,
                'forced_tenth_probability': 1,
                'expected_count_per_ten': '10'
              }
            ]
          },
          'prize_promises': []
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _competition() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/engagement/competitions/$invitationId')) {
        final now = DateTime.now().toUtc();
        return envelope({
          'id': invitationId,
          'title': '本期月冠军',
          'city': '上海',
          'status': 'PUBLISHED',
          'starts_at': now.subtract(const Duration(days: 2)).toIso8601String(),
          'ends_at': now.subtract(const Duration(days: 1)).toIso8601String(),
          'appeal_until': now.add(const Duration(days: 1)).toIso8601String(),
          'rules': {
            'vote_cost': 3,
            'daily_cap': 10,
            'tie_mode': 'MANUAL_REVIEW',
            'void_point_policy': 'HOLD_FOR_APPEAL',
            'ranking_bps': 3000,
            'vote_bps': 3000,
            'official_bps': 4000
          },
          'candidates': []
        });
      }
      if (r.path.endsWith('/artists/catalog')) {
        return envelope({'items': [], 'next_cursor': null});
      }
      if (r.path.endsWith('/engagement/votes')) {
        return envelope({
          'event_id': invitationId,
          'used_today': 0,
          'remaining_today': 10,
          'points_per_vote': 3,
          'items': []
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _conversation(String state) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/conversation/messages')) {
        return envelope(conversation.conversation(status: state));
      }
      return FakeAccountAdapter().defaultReply(r);
    });
Map<String, dynamic> _listing({String status = 'REJECTED'}) => {
      'id': stock.stockId,
      'seller_party_id': personId,
      'content_sha256': 'a' * 64,
      'object_version': 2,
      'current_status': status,
      'data': {
        'title': '本人待补授权作品',
        'city': '长沙',
        'description': '旧单权利证明待补',
        'seller_person_id': artists.personKey,
        'file_id': artists.assetKey,
        'preview_file_id': artists.specKey,
        'participants': [],
        'rights_evidence_ids': [],
        'reviews': {
          'RIGHTS': {'decision': 'REJECT', 'reason': '缺少有效授权证明'},
          'CONTENT': null
        },
      }
    };
FakeAccountAdapter _stockListings({String status = 'REJECTED'}) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/stock/listings')) {
        return envelope({
          'items': [_listing(status: status)],
          'next_cursor': null
        });
      }
      if (r.path.endsWith('/stock/listings/${stock.stockId}')) {
        return envelope(_listing(status: status));
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _mcn() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/gigs/records')) {
        return envelope({
          'items': [gigs.gigData('RELATION', status: 'ACTIVE')],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _wallet({bool active = false, bool expired = false}) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/wallet/summary')) {
        final summary = walletSummary();
        if (active) {
          summary['membership'] = {
            ...summary['membership'] as Map<String, dynamic>,
            'active': true,
            'level': 1,
            'valid_until': _ready,
            'reason': null
          };
        }
        if (expired) {
          summary['membership'] = {
            ...summary['membership'] as Map<String, dynamic>,
            'active': false,
            'level': 0,
            'attained_level': 1,
            'valid_until': _early,
            'reason': 'MEMBERSHIP_EXPIRED',
          };
        }
        return envelope(summary);
      }
      if (r.path.endsWith('/wallet/rules')) {
        return envelope({
          'items': [walletRule()]
        });
      }
      if (r.path.endsWith('/wallet/records')) {
        return envelope({
          'items': [walletEarning()],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _orders() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/trade/records') {
        return envelope({
          'items': [trade.tradeData('ORDER')],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _room() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/cocreation/rooms/$invitationId')) {
        return envelope({
          'id': invitationId,
          'object_version': 2,
          'current_status': 'UNFORMED',
          'title': '家庭合成影片',
          'purpose': '家庭纪念',
          'territory': '中国',
          'deadline': _early,
          'rule_snapshot': creationRule()['rule'],
          'counts': {
            'joined_count': 5,
            'eligible_count': 3,
            'minimum_people': 10,
            'benefit_people': 20,
            'people_remaining': 7,
            'benefit_remaining': 17,
            'payment_confirmed': false
          },
          'participation_sha256': 'b' * 64,
          'allowed_actions': ['READ', 'REQUEST_CANCEL'],
          'cutoff': {
            'at': _early,
            'eligible_count': 3,
            'benefit_eligible': false
          },
          'members': [
            for (var n = 1; n <= 5; n++)
              {
                'person_id': 'f0000000-0000-4000-8000-00000000000$n',
                'active': true,
                'valid': n <= 3
              }
          ],
          'order_id': trade.orderId
        });
      }
      if (r.path.endsWith('/cases') || r.path.endsWith('/cocreation/members')) {
        return envelope({'items': []});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _snippet() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/cocreation/snippets')) {
        final d = {
          'note': '本人个人版',
          'final_version_id': artists.recordKey,
          'person_id': artists.personKey,
          'member_id': invitationId,
          'sharing_allowed': false,
          'file_sha256': 'a' * 64
        };
        return envelope({
          'items': [
            {
              'id': artists.assetKey,
              'kind': 'SNIPPET',
              'object_version': 1,
              'current_status': 'APPROVED',
              'owner_party_id': personId,
              'data': d,
              'content_sha256': communityDigest(d)
            }
          ]
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });

// Same structural record type as the visual runner. Each marker asserts the
// actual route has loaded the requested record/state, not only a shell.
FakeAccountAdapter _hosting() => artists.artistAdapter(override: (r) {
      if (r.path.endsWith('/records/${artists.recordKey}') ||
          r.path.endsWith('/services/${artists.recordKey}')) {
        return envelope({
          ...artists.artistRecord(kind: 'SERVICE', status: 'REQUESTED'),
          'order': null
        });
      }
      return null;
    });
FakeAccountAdapter _growth() => artists.artistAdapter(override: (r) {
      if (r.path.endsWith('/engagement/growth')) {
        return envelope(
            {'account': null, 'items': [], 'starlight_entries': []});
      }
      if (r.path.endsWith('/engagement/rewards')) {
        return envelope({'items': []});
      }
      return null;
    });

FakeAccountAdapter _haloApproved() => artists.artistAdapter(override: (r) {
      if (r.path.endsWith('/records/${artists.recordKey}')) {
        final h = artists.artistRecord(kind: 'HALO', status: 'APPROVED');
        h['data']['valid_from'] = _early;
        h['data']['valid_until'] = _ready;
        return envelope(h);
      }
      return null;
    });
FakeAccountAdapter _invoiceOrganization() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/invoices/orders/${trade.orderId}/eligibility')) {
        return envelope({...eligibilityFixture(), 'order_id': trade.orderId});
      }
      if (r.path.endsWith('/trade/records/${trade.orderId}')) {
        return envelope(trade.tradeData('ORDER'));
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _readDenied(int status) => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/notices/records' ||
          r.path.endsWith(
              '/production/records/${production.productionProjectId}') ||
          r.path.endsWith('/artists/catalog/${artists.listingKey}')) {
        return envelope(
            {'code': status == 401 ? 'UNAUTHENTICATED' : 'NOT_FOUND'},
            status: status, error: true);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _personalDirectory() => FakeAccountAdapter(handler: (r) {
      if (r.path.startsWith('/api/v1/me/business/')) {
        final category = r.path.split('/').last;
        return envelope(businessResponse(category, personId,
            source: r.queryParameters['source'],
            sections: {
              'CONTRACT_SNAPSHOTS': businessSection('CONTRACT_SNAPSHOTS',
                  items: [
                    businessRow('CONTRACT_SNAPSHOTS',
                        title: '本人原合同留存', status: 'SEALED')
                  ]),
              'FINANCE': businessSection('FINANCE', items: [
                businessRow('FINANCE',
                    title: '本人原收入记录', income: incomeFixture())
              ]),
            }));
      }
      if (r.path.endsWith('/licensing/records')) {
        return envelope({
          'items': [licenseData('RESERVATION')],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _pendingContract() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/trade/records/${trade.orderId}')) {
        return envelope(gigs.commercialTrade('ORDER'));
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _creationFailed() => artists.artistAdapter(override: (r) {
      if (r.path.endsWith('/records/${artists.recordKey}') ||
          r.path.endsWith('/services/${artists.recordKey}')) {
        final record = freeRecord('AVATAR_CREATION')
          ..['current_status'] = 'FAILED';
        return envelope(record);
      }
      return null;
    });
FakeAccountAdapter _conversationAwaitingPayment() =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/conversation/messages')) {
        return envelope({'code': 'COMMERCIAL_CONVERSATION_AWAITING_PAYMENT'},
            status: 409, error: true);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
// Two separate server reads: an original recharge is confirmed, and only
// a later summary reports an effective membership. No client inference or
// new recharge, no claims about a real gateway.
const v52RechargeId = 'd1000000-0000-4000-8000-000000000004';
FakeAccountAdapter _rechargeRecovery() {
  bool confirmedRead = false;
  return FakeAccountAdapter(handler: (r) {
    if (r.path.endsWith('/wallet/summary')) {
      final summary = walletSummary();
      summary['membership'] = {
        ...summary['membership'] as Map<String, dynamic>,
        'active': confirmedRead,
        'level': confirmedRead ? 1 : 0,
        'attained_level': 1,
        'valid_until': confirmedRead ? _ready : _early,
        'reason': confirmedRead ? null : 'MEMBERSHIP_EXPIRED',
      };
      return envelope(summary);
    }
    if (r.path.endsWith('/wallet/rules')) {
      return envelope({
        'items': [walletRule()],
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/wallet/records') &&
        r.queryParameters['kind'] == 'RECHARGE') {
      confirmedRead = true;
      return envelope({
        'items': [
          {
            'id': v52RechargeId,
            'kind': 'RECHARGE',
            'owner_party_id': personId,
            'object_version': 2,
            'content_sha256': 'a' * 64,
            'current_status': 'SUCCEEDED',
            'data': {
              'amount_minor': 30000,
              'currency': 'CNY',
              'refunded_minor': 0,
              'occurred_at': _early
            },
          }
        ],
        'next_cursor': null
      });
    }
    return FakeAccountAdapter().defaultReply(r);
  });
}

final v52RemainingScenarios = <({
  String name,
  String route,
  String marker,
  FakeAccountAdapter Function() adapter,
  bool organization
})>[
  (
    name: 'search',
    route: '/search',
    marker: '真实公开姓名',
    adapter: _search,
    organization: false
  ),
  (
    name: 'buyers_city',
    route: '/engagement?view=buyers',
    marker: '同城出品人',
    adapter: _buyers,
    organization: false
  ),
  (
    name: 'producer_public',
    route: '/producers/public?partyId=$personId&city=上海',
    marker: '¥10.99',
    adapter: _buyers,
    organization: false
  ),
  (
    name: 'audition_book',
    route: '/auditions/book?offerId=${audition.auditionOfferId}',
    marker: '试镜专用合成方案',
    adapter: () => _audition(),
    organization: false
  ),
  (
    name: 'review_form',
    route: '/engagement?view=reviews',
    marker: '真实感',
    adapter: _reviews,
    organization: false
  ),
  (
    name: 'notice_public',
    route: '/notices/public?noticeId=${notices.noticeId}',
    marker: '合成通告',
    adapter: _notices,
    organization: false
  ),
  (
    name: 'notice_own_list',
    route: '/notices/records?kind=NOTICE',
    marker: '合成通告',
    adapter: _notices,
    organization: false
  ),
  (
    name: 'notice_submission_list',
    route: '/notices/records?kind=SUBMISSION',
    marker: '投递想演角色',
    adapter: _notices,
    organization: false
  ),
  (
    name: 'notice_self_submit',
    route: '/notices/submit?kind=ROLE&noticeId=${notices.noticeId}',
    marker: '合成通告',
    adapter: _notices,
    organization: false
  ),
  (
    name: 'redemption_catalog',
    route: '/redemption?view=catalog',
    marker: '合成面试权益',
    adapter: _entitlements,
    organization: false
  ),
  (
    name: 'redemption_pool',
    route: '/redemption?view=pool&recordId=$invitationId',
    marker: '本次完整条款',
    adapter: _entitlements,
    organization: false
  ),
  (
    name: 'redemption_grant',
    route: '/redemption?view=grant&recordId=$invitationId',
    marker: '合成面试权益',
    adapter: _entitlements,
    organization: false
  ),
  (
    name: 'redemption_grants',
    route: '/redemption?view=grants',
    marker: '已绑定本人',
    adapter: _entitlements,
    organization: false
  ),
  (
    name: 'competition',
    route: '/engagement?view=competition&recordId=$invitationId',
    marker: '提交本次活动异议',
    adapter: _competition,
    organization: false
  ),
  (
    name: 'conversation_open',
    route: '/gigs/conversation?orderId=${trade.orderId}',
    marker: '这笔原商业订单的私有业务说明',
    adapter: () => _conversation('OPEN'),
    organization: false
  ),
  (
    name: 'conversation_archived',
    route: '/gigs/conversation?orderId=${trade.orderId}',
    marker: '发送本单商业消息',
    adapter: () => _conversation('ARCHIVED'),
    organization: false
  ),
  (
    name: 'stock_listings',
    route: '/stock/listings',
    marker: '本人待补授权作品',
    adapter: _stockListings,
    organization: false
  ),
  (
    name: 'stock_rejected',
    route: '/stock/listing?listingId=${stock.stockId}',
    marker: '缺少有效授权证明',
    adapter: _stockListings,
    organization: false
  ),
  (
    name: 'audition_offer_new',
    route: '/auditions/new',
    marker: '本人测试艺人',
    adapter: () => _audition(offer: true),
    organization: false
  ),
  (
    name: 'mcn_records',
    route: '/mcn',
    marker: '合作',
    adapter: _mcn,
    organization: false
  ),
  (
    name: 'wallet_records',
    route: '/wallet/records?kind=EARNING',
    marker: '290 晶钻',
    adapter: () => _wallet(),
    organization: false
  ),
  (
    name: 'finance_settlement',
    route: '/finance/record?recordId=${finance.settlementKey}',
    marker: '确认本次结算',
    adapter: () => finance.financeAdapter(),
    organization: false
  ),
  (
    name: 'finance_payout',
    route: '/finance/payout/new?agreementId=${finance.agreementKey}',
    marker: '申请待审核',
    adapter: () => finance.financeAdapter(),
    organization: false
  ),
  (
    name: 'orders',
    route: '/orders',
    marker: '私人短片制作',
    adapter: _orders,
    organization: false
  ),
  (
    name: 'scout_active',
    route: '/wallet/scout',
    marker: '本期会员已生效',
    adapter: () => _wallet(active: true),
    organization: false
  ),
  (
    name: 'room_insufficient',
    route: '/cocreation?view=room&recordId=$invitationId',
    marker: '有效人数尚未达到成团条件',
    adapter: _room,
    organization: false
  ),
  (
    name: 'personal_snippet',
    route: '/cocreation?view=snippets',
    marker: '本人个人版',
    adapter: _snippet,
    organization: false
  ),
  (
    name: 'audition_refund_required',
    route: '/auditions/booking?bookingId=${audition.auditionId}',
    marker: '退款处理中 · 等待核验',
    adapter: () => _audition(status: 'REFUND_REQUIRED'),
    organization: false
  ),
  (
    name: 'artist_hosting',
    route:
        '/artists/service?personId=${artists.personKey}&recordId=${artists.recordKey}',
    marker: '托管',
    adapter: _hosting,
    organization: false
  ),
  (
    name: 'artist_growth',
    route: '/engagement?view=growth&recordId=${artists.personKey}',
    marker: '本艺人尚无已核算成长账户',
    adapter: _growth,
    organization: false
  ),
  (
    name: 'finance_payout_detail',
    route: '/finance/record?recordId=${finance.payoutKey}',
    marker: '申请金额',
    adapter: () => finance.financeAdapter(),
    organization: false
  ),
  (
    name: 'loading_notice',
    route: '/notices/catalog',
    marker: '正在读取本页信息',
    adapter: () => FakeAccountAdapter(),
    organization: false
  ),
  (
    name: 'artist_list',
    route: '/artists',
    marker: '本人测试艺人',
    adapter: () => artists.artistAdapter(),
    organization: false
  ),
  (
    name: 'stock_new',
    route: '/stock/new',
    marker: '卖方具体真人',
    adapter: () => artists.artistAdapter(
        override: (r) => r.path.endsWith('/sales-publications') ||
                r.path.endsWith('/participant-options')
            ? envelope({'items': [], 'next_cursor': null})
            : null),
    organization: false
  ),
  (
    name: 'halo_new',
    route: '/artists/form?mode=HALO&personId=${artists.personKey}',
    marker: '点亮主角光环',
    adapter: () => artists.artistAdapter(),
    organization: false
  ),
  (
    name: 'halo_approved',
    route:
        '/artists/record?personId=${artists.personKey}&recordId=${artists.recordKey}',
    marker: '这份认证申请已通过',
    adapter: _haloApproved,
    organization: false
  ),
  (
    name: 'production_version',
    route: '/production/version?versionId=${production.productionVersionId}',
    marker: '确认这版剧本',
    adapter: () => production.productionAdapter(),
    organization: false
  ),
  (
    name: 'invoice_enterprise',
    route: '/invoices?orderId=${trade.orderId}',
    marker: '纳税人识别号',
    adapter: _invoiceOrganization,
    organization: false
  ),
  (
    name: 'plaza_video_channel',
    route: '/square',
    marker: '雨巷来信',
    adapter: visualAdapter,
    organization: false
  ),
  (
    name: 'notification_system',
    route: '/messages',
    marker: '系统通知',
    adapter: visualAdapter,
    organization: false
  ),
  (
    name: 'expired_session',
    route: '/notices/records?kind=NOTICE',
    marker: '登录已过期',
    adapter: () => _readDenied(401),
    organization: false
  ),
  (
    name: 'denied_production',
    route: '/production/project?projectId=${production.productionProjectId}',
    marker: '当前无法查看',
    adapter: () => _readDenied(403),
    organization: false
  ),
  (
    name: 'public_removed',
    route: '/artists/public?listingId=${artists.listingKey}',
    marker: '这份资料当前未公开，可能已下架。',
    adapter: () => _readDenied(404),
    organization: false
  ),
  (
    name: 'help',
    route: '/help',
    marker: '查找帮助',
    adapter: () => FakeAccountAdapter(),
    organization: false
  ),
  (
    name: 'audition_refunded',
    route: '/auditions/booking?bookingId=${audition.auditionId}',
    marker: '本次核实退款金额',
    adapter: () => _audition(status: 'REFUNDED'),
    organization: false
  ),
  (
    name: 'finance_directory',
    route: '/finance',
    marker: '查看本人结算',
    adapter: () => finance.financeAdapter(),
    organization: false
  ),
  (
    name: 'income_directory',
    route: '/library?section=income',
    marker: '本人原收入记录',
    adapter: _personalDirectory,
    organization: false
  ),
  (
    name: 'contract_directory',
    route: '/library?section=contracts',
    marker: '本人原合同留存',
    adapter: _personalDirectory,
    organization: false
  ),
  (
    name: 'license_directory',
    route: '/licensing?kind=RESERVATION',
    marker: '合同与许可',
    adapter: _personalDirectory,
    organization: false
  ),
  (
    name: 'commercial_pending_signature',
    route: '/trade/record?recordId=${trade.orderId}&section=contract',
    marker: '非标商单 · 先核对签署前置',
    adapter: _pendingContract,
    organization: false
  ),
  (
    name: 'artist_creation_failed',
    route:
        '/artists/service?personId=${artists.personKey}&recordId=${artists.recordKey}',
    marker: '免费服务未交付，无付款退款',
    adapter: _creationFailed,
    organization: false
  ),
  (
    name: 'scout_expired',
    route: '/wallet/scout',
    marker: '原会员年已到期，续年资格尚未生效',
    adapter: () => _wallet(expired: true),
    organization: false
  ),
  (
    name: 'conversation_awaiting_payment',
    route: '/gigs/conversation?orderId=${trade.orderId}',
    marker: '原商业订单尚无核实收款，会话未开放',
    adapter: _conversationAwaitingPayment,
    organization: false
  ),
  (
    name: 'stock_unlisted',
    route: '/stock/listing?listingId=${stock.stockId}',
    marker: '普通下架停止新销售',
    adapter: () => _stockListings(status: 'UNLISTED'),
    organization: false
  ),
  (
    name: 'scout_recharge_recovery',
    route: '/wallet/scout',
    marker: '本期会员已生效',
    adapter: _rechargeRecovery,
    organization: false
  ),
];
