// Actual application routes, isolated API fixtures; never a live money or
// personal-data request. Opt-in PNGs complement the existing behaviour tests.
import 'dart:async';
import 'package:dio/dio.dart' show ResponseBody;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderImage;
import 'package:flutter/services.dart';
import 'package:jingjingshangri_app/trade/trade_widgets.dart'
    show tradeReference;
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:jingjingshangri_app/app.dart';
import 'package:jingjingshangri_app/account/account_session.dart';
import '../stock/stock_test.dart' as stock;
import '../plaza/plaza_data_test.dart' show plazaArtist, plazaNotice;
import '../support/collections_tickets_test.dart' show prefs;
import 'package:jingjingshangri_app/services/user_provider.dart';
import '../account/fake_account_api.dart';
import '../contracts/contract_fixtures.dart'
    show contractSession, snapshotId, snapshotData;
import '../auditions/auditions_fixtures.dart' as audition;
import '../notices/notices_test.dart' as notices;
import '../finance/finance_fixtures.dart' as finance;
import '../projects/project_fixtures.dart' as projects;
import '../customization/customization_fixtures.dart' as customization;
import '../production/fulfillment_fixtures.dart' as fulfillment;
import '../artists/artists_fixtures.dart' as artists;
import '../gigs/gig_fixtures.dart' as gigs;
import '../trade/trade_fixtures.dart' as trade;
import '../engagement/contract_six_test.dart' show link;
import '../licensing/license_fixtures.dart';
import '../privacy/account_execution_policy_test.dart' as privacy;
import '../production/production_fixtures.dart';
import '../support/invoices_test.dart' show invoiceFixture;
import '../trade/cashier_widgets_test.dart'
    show approvedOrder, cashierRoute, readCashier, cashierAction;
import '../trade/trade_api_test.dart' show buyerSession;
import '../wallet/wallet_fixtures.dart';
import '../stock/v5_test_host.dart' show reveal;
import 'app_navigation_test.dart' show frames;
import 'v52_remaining_scenarios.dart';
import 'v52_current_shell_visual_test.dart'
    show capture, loadVisualFonts, saveCurrent, visualAdapter;

FakeAccountAdapter _wallet() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/wallet/summary') return envelope(walletSummary());
      if (r.path == '/api/v1/wallet/rules') {
        return envelope({
          'items': [walletRule()]
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _guardian() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/guardians/records/$invitationId') {
        return envelope(link());
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _license() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/records')) {
        return envelope({
          'items': [licenseData('PRODUCT')],
          'next_cursor': null
        });
      }
      if (r.path.endsWith(productId)) return envelope(licenseData('PRODUCT'));
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _invoice() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/invoices/requests/$invitationId') {
        return envelope(invoiceFixture(state: 'NEEDS_INFO'));
      }
      return FakeAccountAdapter().defaultReply(r);
    });

FakeAccountAdapter _gig() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/gigs/catalogue') return envelope(gigs.catalogue());
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _feedback() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/support/tickets/$personId') {
        return envelope({
          'id': personId,
          'party_id': personId,
          'kind': 'FEEDBACK',
          'title': '待补件的问题',
          'current_status': 'NEEDS_INFO',
          'object_version': 3,
        });
      }
      if (r.path.endsWith('/history')) {
        return envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _infringement() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/infringement/cases/$invitationId') {
        return envelope({
          'id': invitationId,
          'current_status': 'NOTICE_DELIVERED',
          'object_version': 3,
          'notice': <String, Object?>{},
          'deliveries': <String, Object?>{},
          'restriction_active': true,
          'history': [
            {'action': 'FREEZE', 'at': '2026-11-30T07:00:01.123Z'}
          ],
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _redemption(bool fail) => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/redemption/pools') {
        return fail
            ? envelope({'code': 'SERVICE_UNAVAILABLE'},
                status: 503, error: true)
            : envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });

FakeAccountAdapter _tradeState({String? paymentStatus, String? refundStatus}) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith(trade.orderId)) return envelope(approvedOrder());
      if (r.path.endsWith(trade.paymentId)) {
        return envelope(
            trade.tradeData('PAYMENT', status: paymentStatus ?? 'SUCCEEDED'));
      }
      if (r.path.endsWith(trade.refundId)) {
        return envelope(
            trade.tradeData('REFUND', status: refundStatus ?? 'REQUESTED'));
      }
      if (r.path == '/api/v1/trade/records') {
        return envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _refundForm() {
  final order = trade.tradeData('ORDER', status: 'PARTIALLY_PAID');
  order['data']['quote']['customization'] =
      fulfillment.fulfillmentData()['source'];
  order['data']['quote']['lines'][0]
      ['product_profile'] = {'version': 'V5', 'type': 'PRIVATE_CUSTOMIZATION'};
  order['data']['quote']['lines'][0]['specification']
      ['customization_delivery'] = fulfillment.fulfillmentTerms();
  final other = trade.tradeData('REFUND', status: 'REQUESTED');
  other['data']['payment_id'] = otherVersionId;
  other['data']['amount_minor'] = 1500;
  other['data']['allocations'] = [
    {'line_id': 'production', 'amount_minor': 1500}
  ];
  return fulfillment.fulfillmentAdapter(override: (r) {
    if (r.path.endsWith(trade.paymentId)) {
      return envelope(trade.tradeData('PAYMENT', status: 'SUCCEEDED'));
    }
    if (r.path.endsWith(trade.orderId)) return envelope(order);
    if (r.path == '/api/v1/trade/records') {
      return envelope({
        'items': r.queryParameters['kind'] == 'REFUND' ? [other] : [],
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/fulfillment')) {
      return envelope(fulfillment.fulfillmentData(cancelled: true));
    }
    return null;
  });
}

FakeAccountAdapter _auditionBooking() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/records/${audition.auditionId}')) {
        return envelope(audition.auditionBooking());
      }
      if (r.path.endsWith('/supplements')) {
        return envelope({'booking_id': audition.auditionId, 'items': []});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _noticeRecord(bool closed) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/records/${notices.submissionId}')) {
        final record =
            notices.noticeRecord(status: closed ? 'CLOSED' : 'INTERESTED');
        if (closed) {
          record['kind'] = 'CASE';
          record['chat_enabled'] = false;
          record['data'] = {
            'submission_id': notices.noticeId,
            'cooperation': 'MUTUAL_V3'
          };
        } else {
          record['data']['case_id'] = notices.consentId;
        }
        return envelope(record);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _noticePublish() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/notices/rules')) {
        return envelope({
          'items': [
            {
              'id': notices.noticeId,
              'content_sha256': 'c' * 64,
              'rule': {
                'version': '普通版',
                'publishing_policy': 'VERIFIED_ADULT_20261111',
                'terms': '成年实名普通发布',
                'submission_days': 7,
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
      if (r.path.endsWith('/eligibility')) {
        return envelope({
          'rule_id': notices.noticeId,
          'rule_sha256': 'c' * 64,
          'active': true,
          'level': 0,
          'source_ids': <String>[],
          'types': ['COMMERCIAL'],
          'reason': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _noticeInvite() => FakeAccountAdapter(handler: (r) {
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
      if (r.path.endsWith('/invitation-context')) {
        return envelope({
          'rule_id': notices.noticeId,
          'listing_id': notices.submissionId,
          'person_id': personId,
          'avatar_id': notices.avatarId,
          'consent_id': notices.consentId,
          'target_party_id': orgId,
          'display_name': '本次公开艺人'
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _licenseReader(bool expired) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/content')) {
        return envelope({
          'record_id': readingId,
          'watermarked_text': '仅供阅读 | 水印\n私有正文',
          'allows_generation': false
        });
      }
      if (r.path.endsWith(readingId)) {
        final data = licenseData('READING');
        if (expired) data['data']['valid_until'] = '2020-01-01T00:00:00.000Z';
        return envelope(data);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _contract() => FakeAccountAdapter(handler: (r) {
      if (r.path.contains('/content')) return envelope(snapshotData());
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _cocreation() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/customization-requests') {
        return envelope({
          'items': [customization.summary(status: 'SUBMITTED')],
          'next_cursor': null
        });
      }
      if (r.path == '/api/v1/cocreation/creation-options') {
        return envelope({
          'items': [],
          'next_cursor': null,
          'unavailable_reason': r.queryParameters['kind'] == 'PRODUCER'
              ? 'CUSTOMIZATION_MERCHANT_NOT_CONFIGURED'
              : null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _participation(String kind) {
  final record = projects.projectData(kind,
      status: 'APPROVED', owner: kind == 'PARTICIPATION' ? personId : orgId);
  final id = record['id'];
  return FakeAccountAdapter(handler: (r) {
    if (r.path == '/api/v1/projects/records/$id') return envelope(record);
    if (r.path == '/api/v1/projects/records/$id/confirmations') {
      return envelope({'items': []});
    }
    if (r.path == '/api/v1/projects/participations/$id/progress') {
      return envelope({'agreement_id': id, 'order_id': null, 'milestones': []});
    }
    if (r.path == '/api/v1/projects/projects') {
      return envelope({'items': [], 'next_cursor': null});
    }
    return FakeAccountAdapter().defaultReply(r);
  });
}

FakeAccountAdapter _publicDetails() {
  final base = visualAdapter();
  return FakeAccountAdapter(handler: (r) {
    if (r.path == '/api/v1/artists/catalog/${artists.listingKey}') {
      return envelope(plazaArtist(name: '林知夏', city: '上海'));
    }
    if (r.path == '/api/v1/stock/catalog/${stock.stockId}') {
      return envelope(stock.stockOffer()..['title'] = '雨巷来信');
    }
    if (r.path == '/api/v1/notices/catalog/${notices.noticeId}') {
      return envelope(plazaNotice());
    }
    return base.handler!(r);
  });
}

FakeAccountAdapter _stockPurchase(String status) =>
    FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/purchases/${trade.orderId}')) {
        return envelope(stock.stockPurchase(status: status));
      }
      if (r.path.endsWith('/content')) {
        return envelope({'code': 'PRIVATE_CONTENT_MISMATCH'},
            status: 503, error: true);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _story() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/customization-categories') {
        return envelope({
          'items': [customization.category()]
        });
      }
      if (r.path == '/api/v1/customization-requests') {
        return envelope({
          'items': [customization.summary()],
          'next_cursor': null
        });
      }
      if (r.path
          .endsWith('/customization-requests/${customization.requestId}')) {
        return envelope(customization.story());
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _quote() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith(trade.quoteId)) {
        return envelope(trade.tradeData('QUOTE'));
      }
      if (r.path.endsWith(trade.orderId)) {
        return envelope(trade.tradeData('ORDER'));
      }
      if (r.path == '/api/v1/trade/records') {
        return envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _collections() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/collections/preferences')) return envelope(prefs());
      if (r.path.endsWith('/collections/favorites')) {
        return envelope({
          'items': [
            {
              'kind': 'STOCK',
              'target_id': personId,
              'recorded_at': '2026-10-30T00:00:00Z',
              'availability': 'UNAVAILABLE',
              'title': null,
              'city': null
            }
          ],
          'next_cursor': null
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _haloSupplement() => artists.artistAdapter(override: (r) {
      if (r.path ==
          '${artists.artistRoot}/people/${artists.personKey}/records/${artists.recordKey}') {
        final original =
            artists.artistRecord(kind: 'HALO', status: 'NEEDS_MATERIAL');
        original['data']['level'] = 2;
        original['data']['service_id'] = artists.specKey;
        original['data']['review'] = {'reason': '请补充本人的清晰全身照片，其他原材料继续沿用。'};
        return envelope(original);
      }
      return null;
    });

typedef Scenario = ({
  String name,
  String route,
  String marker,
  FakeAccountAdapter Function() adapter,
  bool organization
});

void main() {
  testWidgets('业务编号短显示但可复制完整原编号', (t) async {
    String? copied;
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied = call.arguments['text'] as String;
      }
      return null;
    });
    addTearDown(() =>
        messenger.setMockMethodCallHandler(SystemChannels.platform, null));
    await t.pumpWidget(MaterialApp(
        home: Scaffold(body: tradeReference('原订单编号', trade.orderId))));
    expect(find.text(trade.orderId), findsNothing);
    await t.tap(find.byTooltip('复制原订单编号'));
    await t.pump();
    expect(copied, trade.orderId);
  });
  final scenarios = <Scenario>[
    (
      name: 'cashier',
      route: '${cashierRoute}deposit',
      marker: '本次节点金额',
      adapter: () => readCashier(order: approvedOrder()),
      organization: false
    ),
    (
      name: 'guardian',
      route: '/contract-six/guardians?id=$invitationId',
      marker: '本次办理事项',
      adapter: _guardian,
      organization: false
    ),
    (
      name: 'wallet',
      route: '/wallet',
      marker: '可消费余额',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'points',
      route: '/wallet/points',
      marker: '当前可用晶钻',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'scout',
      route: '/wallet/scout',
      marker: '合格消费成长',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'license_catalog',
      route: '/licensing/catalog',
      marker: '回到那年夏天',
      adapter: _license,
      organization: true
    ),
    (
      name: 'license_detail',
      route: '/licensing/record?recordId=$productId',
      marker: '回到那年夏天',
      adapter: _license,
      organization: true
    ),
    (
      name: 'production',
      route: '/production/project?projectId=$productionProjectId',
      marker: '当前待办：审阅并确认当前剧本',
      adapter: () => productionAdapter(),
      organization: false
    ),
    (
      name: 'privacy',
      route: '/privacy/requests?view=request&recordId=${privacy.requestId}',
      marker: '本人提出申请',
      adapter: () => privacy.adapterFor('CLOSE_ACCOUNT', closure: true),
      organization: false
    ),
    (
      name: 'invoice',
      route: '/invoices?invoiceId=$invitationId',
      marker: '测试抬头',
      adapter: _invoice,
      organization: false
    ),
    (
      name: 'order',
      route: '/trade/record?recordId=${trade.orderId}',
      marker: '订单已核销金额（含余额）',
      adapter: () => readCashier(order: approvedOrder()),
      organization: false
    ),
    (
      name: 'payment',
      route: '/trade/record?recordId=${trade.paymentId}',
      marker: '测试环境的渠道回执',
      adapter: () => readCashier(
          payments: [trade.tradeData('PAYMENT', status: 'SUCCEEDED')]),
      organization: false
    ),
    (
      name: 'artist',
      route: '/artists/person?personId=${artists.personKey}',
      marker: '本人测试艺人',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'avatar',
      route:
          '/artists/avatar?personId=${artists.personKey}&avatarId=${artists.avatarKey}',
      marker: '本人的测试数字人',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'gig',
      route: '/gigs',
      marker: '合成品牌商单',
      adapter: _gig,
      organization: false
    ),
    (
      name: 'feedback',
      route: '/support/ticket?ticketId=$personId',
      marker: '待补件的问题',
      adapter: _feedback,
      organization: false
    ),
    (
      name: 'infringement',
      route: '/contract-six/infringement?id=$invitationId',
      marker: '限制内容使用',
      adapter: _infringement,
      organization: false
    ),
    (
      name: 'redemption_empty',
      route: '/redemption?view=pools',
      marker: '暂无已审开放活动',
      adapter: () => _redemption(false),
      organization: false
    ),
    (
      name: 'redemption_error',
      route: '/redemption?view=pools',
      marker: '服务暂时不可用',
      adapter: () => _redemption(true),
      organization: false
    ),
    (
      name: 'settings',
      route: '/settings',
      marker: '帮助与反馈',
      adapter: () => FakeAccountAdapter(),
      organization: false
    ),
    (
      name: 'organization_owner',
      route: '/my',
      marker: '经营与收益',
      adapter: () => FakeAccountAdapter(),
      organization: true
    ),
    (
      name: 'organization_member',
      route: '/my',
      marker: '经营与收益',
      adapter: () => FakeAccountAdapter(),
      organization: true
    ),
    (
      name: 'payment_unknown',
      route: '/trade/record?recordId=${trade.paymentId}',
      marker: '结果待核实',
      adapter: () => _tradeState(paymentStatus: 'UNKNOWN'),
      organization: false
    ),
    (
      name: 'payment_closed',
      route: '/trade/record?recordId=${trade.paymentId}',
      marker: '付款已关闭',
      adapter: () => _tradeState(paymentStatus: 'CLOSED'),
      organization: false
    ),
    (
      // PAYMENT has no FAILED enum in the current contract; never display
      // an unsupported response as confirmed non-settlement.
      name: 'payment_invalid_failed',
      route: '/trade/record?recordId=${trade.paymentId}',
      marker: '交易记录格式无法识别，请重新读取',
      adapter: () => _tradeState(paymentStatus: 'FAILED'),
      organization: false
    ),
    (
      name: 'refund_requested',
      route: '/trade/record?recordId=${trade.refundId}',
      marker: '按原约定申请退回',
      adapter: () => _tradeState(),
      organization: false
    ),
    (
      name: 'refund_form',
      route: '/trade/refund?paymentId=${trade.paymentId}',
      marker: '可申请 ¥5.00',
      adapter: _refundForm,
      organization: false
    ),
    (
      name: 'audition_booking',
      route: '/auditions/booking?bookingId=${audition.auditionId}',
      marker: '明确确认本次全部取样已收到',
      adapter: _auditionBooking,
      organization: false
    ),
    (
      name: 'notice_publish',
      route: '/notices/new',
      marker: '通告标题',
      adapter: _noticePublish,
      organization: false
    ),
    (
      name: 'notice_invite',
      route:
          '/notices/submit?kind=INVITATION&listingId=${notices.submissionId}',
      marker: '本次公开艺人',
      adapter: _noticeInvite,
      organization: false
    ),
    (
      name: 'notice_replied',
      route: '/notices/record?recordId=${notices.submissionId}',
      marker: '请查看下方客服工单',
      adapter: () => _noticeRecord(false),
      organization: false
    ),
    (
      name: 'notice_closed',
      route: '/notices/record?recordId=${notices.submissionId}',
      marker: '合作沟通已结束。',
      adapter: () => _noticeRecord(true),
      organization: false
    ),
    (
      name: 'license_reading',
      route: '/licensing/reading?recordId=$readingId',
      marker: '私有正文',
      adapter: () => _licenseReader(false),
      organization: true
    ),
    (
      name: 'license_expired',
      route: '/licensing/reading?recordId=$readingId',
      marker: '阅稿授权已失效或你不是指定读者，正文已清空。',
      adapter: () => _licenseReader(true),
      organization: true
    ),
    (
      name: 'contract_original',
      route: '/contract?snapshotId=$snapshotId',
      marker: '仅供当前授权账号阅读',
      adapter: _contract,
      organization: true
    ),
    (
      name: 'cocreation_missing_producer',
      route: '/cocreation?view=new&recordId=${customization.requestId}',
      marker: '保存共创房间',
      adapter: _cocreation,
      organization: false
    ),
    (
      name: 'finance_agreement',
      route: '/finance/agreement?agreementId=${finance.agreementKey}',
      marker: '本约定累计已核实付款',
      adapter: () => finance.financeAdapter(),
      organization: false
    ),
    (
      name: 'project_plan',
      route: '/projects/record?recordId=${projects.planKey}',
      marker: '六层权利、角色费用与责任按此完整方案办理。',
      adapter: () => projects.projectsAdapter(),
      organization: false
    ),
    (
      name: 'project_release',
      route: '/projects/record?recordId=${projects.releaseKey}',
      marker: '尚无已核实结果',
      adapter: () => projects.projectsAdapter(),
      organization: false
    ),
    (
      name: 'participation',
      route:
          '/projects/participation?view=agreement&recordId=${projects.projectData('PARTICIPATION')['id']}',
      marker: '本人同意本次约定',
      adapter: () => _participation('PARTICIPATION'),
      organization: false
    ),
    (
      name: 'income_agreement',
      route:
          '/projects/income?view=agreement&recordId=${projects.projectData('INCOME_AGREEMENT')['id']}',
      marker: '本人同意本次约定',
      adapter: () => _participation('INCOME_AGREEMENT'),
      organization: false
    ),
    (
      name: 'organization_account',
      route: '/account',
      marker: '机构成员',
      adapter: () => FakeAccountAdapter(),
      organization: true
    ),
    (
      name: 'login',
      route: '/login',
      marker: '获取验证码',
      adapter: () => FakeAccountAdapter(),
      organization: false
    ),
    (
      name: 'artist_identity',
      route: '/artists/form?mode=IDENTITY&personId=${artists.personKey}',
      marker: '实名认证免费',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'artist_consent',
      route: '/artists/form?mode=CONSENT&personId=${artists.personKey}',
      marker: '确认使用授权',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'artist_create_avatar',
      route: '/artists/form?mode=AVATAR&personId=${artists.personKey}',
      marker: '基础创建与托管永久免费',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'halo_supplement',
      route:
          '/artists/form?mode=SUPPLEMENT&personId=${artists.personKey}&recordId=${artists.recordKey}',
      marker: '本次实际补件意见',
      adapter: _haloSupplement,
      organization: false
    ),
    (
      name: 'public_artist',
      route: '/artists/public?listingId=${artists.listingKey}',
      marker: '林知夏',
      adapter: _publicDetails,
      organization: false
    ),
    (
      name: 'artist_authorized_image',
      route: '/artists/public?listingId=${artists.listingKey}',
      marker: '读取图片预览 1',
      adapter: _publicDetails,
      organization: false
    ),
    (
      name: 'stock_product',
      route: '/stock/video?listingId=${stock.stockId}',
      marker: '雨巷来信',
      adapter: _publicDetails,
      organization: false
    ),
    (
      name: 'stock_purchased',
      route: '/stock/purchase?orderId=${trade.orderId}',
      marker: '尚未播放已购影片',
      adapter: () => _stockPurchase('ACTIVE'),
      organization: false
    ),
    (
      name: 'stock_revoked',
      route: '/stock/purchase?orderId=${trade.orderId}',
      marker: '作品许可已撤回',
      adapter: () => _stockPurchase('REVOKED'),
      organization: false
    ),
    (
      name: 'stock_await_payment',
      route: '/stock/purchase?orderId=${trade.orderId}',
      marker: '合成现货作品',
      adapter: () => _stockPurchase('AWAITING_PAYMENT'),
      organization: false
    ),
    (
      name: 'quote',
      route: '/trade/record?recordId=${trade.quoteId}',
      marker: '确认报价形成订单',
      adapter: _quote,
      organization: false
    ),
    (
      name: 'wallet_recharge',
      route: '/wallet/recharge',
      marker: '充值服务暂未开放',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'story_list',
      route: '/customization',
      marker: '家庭故事',
      adapter: _story,
      organization: false
    ),
    (
      name: 'story_draft',
      route: '/customization/request?requestId=${customization.requestId}',
      marker: '故事内容',
      adapter: _story,
      organization: false
    ),
    (
      name: 'story_new',
      route: '/customization/new',
      marker: '家庭故事',
      adapter: _story,
      organization: false
    ),
    (
      name: 'collections',
      route: '/saved',
      marker: '内容已不可用',
      adapter: _collections,
      organization: false
    ),
    (
      name: 'production_service',
      route: '/production/services',
      marker: '以本次确认报价为准',
      adapter: () => FakeAccountAdapter(),
      organization: false
    ),
    (
      name: 'public_project_catalog',
      route: '/projects/catalogue',
      marker: '查看项目',
      adapter: () => projects.projectsAdapter(),
      organization: false
    ),
    ...v52RemainingScenarios,
  ];
  for (final variant in [
    (width: 390.0, scale: 1.0),
    (width: 320.0, scale: 2.0)
  ]) {
    for (final scenario in scenarios) {
      testWidgets(
          'V5.2 业务 ${scenario.name} ${variant.width.toInt()}/${variant.scale}',
          (t) async {
        final loading = scenario.name == 'loading_notice'
            ? Completer<ResponseBody>()
            : null;
        final adapter = loading == null
            ? scenario.adapter()
            : FakeAccountAdapter(handler: (r) {
                if (r.path == '/api/v1/notices/catalog') return loading.future;
                return FakeAccountAdapter().defaultReply(r);
              });
        final s = scenario.name == 'login'
            ? AccountSession(api: adapter.createApi())
            : (await t.runAsync(() => scenario.organization
                ? contractSession(adapter,
                    owner: scenario.name != 'organization_member')
                : buyerSession(adapter)))!;
        if (scenario.name == 'organization_owner' ||
            scenario.name == 'organization_member') {
          final organization = identity(orgId,
              owner: scenario.name == 'organization_owner', name: '青禾制作工作室');
          organization['party']['current_status'] = 'ACTIVE';
          s.select(organization);
        }
        SharedPreferences.setMockInitialValues({'onboarding_seen_v12_3': true});
        final size = Size(variant.width, 838);
        t.view.physicalSize = size;
        t.view.devicePixelRatio = 1;
        t.view.padding = const FakeViewPadding(top: 32, bottom: 10);
        t.platformDispatcher.defaultRouteNameTestValue = scenario.route;
        t.platformDispatcher.textScaleFactorTestValue = variant.scale;
        addTearDown(t.view.reset);
        addTearDown(t.platformDispatcher.clearDefaultRouteNameTestValue);
        addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
        if (capture) await t.runAsync(loadVisualFonts);
        final legacy = UserProvider();
        await legacy.restore();
        final boundary = GlobalKey();
        await t.pumpWidget(RepaintBoundary(
            key: boundary,
            child: MultiProvider(providers: [
              ChangeNotifierProvider.value(value: s),
              ChangeNotifierProvider.value(value: legacy)
            ], child: const JingjingShangriApp())));
        await frames(t);
        if (capture &&
            ['public_artist', 'stock_product'].contains(scenario.name)) {
          for (var n = 0; n < 8; n++) {
            await t.runAsync(
                () => Future<void>.delayed(const Duration(milliseconds: 25)));
            await t.pump(const Duration(milliseconds: 100));
          }
        }
        expect(t.takeException(), isNull, reason: '初始布局 ${scenario.name}');
        await saveCurrent(
            t, boundary, '${variant.width.toInt()}_${scenario.name}', size);
        if (scenario.name == 'notice_publish' ||
            scenario.name == 'notice_invite') {
          final rule = scenario.name == 'notice_publish'
              ? find.widgetWithText(
                  DropdownButtonFormField<String>, '选择已生效发布规则')
              : find.byType(DropdownButtonFormField<String>);
          await reveal(t, rule);
          await t.tap(rule.hitTestable().first);
          await frames(t);
          final selected = find
              .text(scenario.name == 'notice_publish'
                  ? '普通版 · 投稿7天 · 普通实名发布'
                  : '已审测试规则')
              .last;
          await t.tap(selected);
          await frames(t);
          if (scenario.name == 'notice_publish') {
            final category = find.widgetWithText(ListTile, '商单');
            await reveal(t, category);
            await t.tap(category.hitTestable());
            await frames(t);
          }
        }
        if (scenario.name == 'invoice_enterprise') {
          final enterprise = find.widgetWithText(ListTile, '企业/单位');
          await reveal(t, enterprise);
          await t.tap(enterprise.hitTestable());
          await frames(t);
        }
        if (scenario.name == 'plaza_video_channel') {
          final channel = find.text('视频');
          await reveal(t, channel);
          await t.tap(channel.hitTestable().first);
          await frames(t);
        }
        if (scenario.name == 'notification_system') {
          final channel =
              find.byKey(const ValueKey('notification-channel:SYSTEM'));
          await reveal(t, channel);
          await t.tap(channel.hitTestable());
          await frames(t);
        }
        if (scenario.name == 'buyers_city') {
          final city = find.byType(TextField);
          await reveal(t, city);
          await t.enterText(city.first, '上海');
          FocusManager.instance.primaryFocus?.unfocus();
          await frames(t);
          final read = find.text('读取同城名单');
          await reveal(t, read);
          await t.tap(read.hitTestable());
          await frames(t);
        }
        if (scenario.name == 'review_form') {
          final field =
              find.widgetWithText(DropdownButtonFormField<String>, '本人已付款原订单');
          await reveal(t, field);
          final dropdown = t.widget<DropdownButtonFormField<String>>(field);
          dropdown.onChanged!(trade.orderId);
          await frames(t);
        }
        if (scenario.name == 'audition_offer_new') {
          final field =
              find.widgetWithText(DropdownButtonFormField<String>, '选择具体真人');
          await reveal(t, field);
          t
              .widget<DropdownButtonFormField<String>>(field)
              .onChanged!(artists.personKey);
          await frames(t);
        }
        if (scenario.name == 'artist_authorized_image') {
          final read = find.text('读取图片预览 1');
          await reveal(t, read);
          await t.tap(read.hitTestable());
          final loaded = find.byWidgetPredicate(
              (w) => w is Image && w.semanticLabel == '获准公开图片 1');
          for (var n = 0; n < 30 && loaded.evaluate().isEmpty; n++) {
            await t.runAsync(
                () => Future<void>.delayed(const Duration(milliseconds: 20)));
            await t.pump(const Duration(milliseconds: 100));
          }
          expect(loaded, findsOneWidget);
          await reveal(t, loaded);
          final raw =
              find.descendant(of: loaded, matching: find.byType(RawImage));
          for (var n = 0; n < 40; n++) {
            if (raw.evaluate().isNotEmpty &&
                t.renderObject<RenderImage>(raw).image != null) {
              break;
            }
            await t.runAsync(
                () => Future<void>.delayed(const Duration(milliseconds: 25)));
            await t.pump(const Duration(milliseconds: 100));
          }
          expect(t.renderObject<RenderImage>(raw).image, isNotNull);
          await t.pump(const Duration(milliseconds: 400));
          await saveCurrent(t, boundary,
              '${variant.width.toInt()}_artist_authorized_image_read', size);
          expect(
              adapter.requests.where((r) =>
                  r.path.endsWith('/assets/${artists.assetKey}/content')),
              isNotEmpty);
        }
        if (scenario.name == 'scout_recharge_recovery') {
          expect(find.text('会员特权当前未生效'), findsOneWidget);
          final recharge = find.text('核对原充值记录');
          await reveal(t, recharge);
          await t.tap(recharge.hitTestable());
          await frames(t);
          final record = find.byKey(ValueKey('wallet-record-$v52RechargeId'));
          await reveal(t, record);
          await t.tap(record.hitTestable());
          await frames(t);
          expect(find.textContaining('渠道事实已核实'), findsWidgets);
          expect(find.textContaining('300.00'), findsWidgets);
          await saveCurrent(t, boundary,
              '${variant.width.toInt()}_scout_recharge_original', size);
          Navigator.of(t.element(record)).pop();
          await frames(t);
          final refresh = find.text('重新核对本页');
          await reveal(t, refresh);
          await t.tap(refresh.hitTestable());
          await frames(t);
          Scrollable.of(t.element(refresh)).position.jumpTo(0);
          await frames(t);
          expect(find.textContaining('不表示本次充值刚恢复'), findsWidgets);
          expect(find.text('会员特权当前未生效'), findsNothing);
        }
        final target = scenario.name == 'invoice_enterprise' ||
                scenario.name == 'help'
            ? find.widgetWithText(TextField, scenario.marker)
            : scenario.name == 'stock_new'
                ? find.widgetWithText(
                    DropdownButtonFormField<String>, scenario.marker)
                : scenario.name == 'story_draft'
                    ? find.byKey(const ValueKey('story-field-story'))
                    : scenario.name == 'notice_publish'
                        ? find.widgetWithText(TextFormField, scenario.marker)
                        : scenario.name == 'guardian'
                            ? find.widgetWithText(
                                DropdownButtonFormField<String>,
                                scenario.marker)
                            : find.textContaining(scenario.marker);
        for (var n = 0; target.evaluate().isEmpty && n < 35; n++) {
          final scrollers = find.byType(Scrollable);
          expect(scrollers, findsWidgets,
              reason: '找不到业务控件 ${scenario.name}: ${scenario.marker}');
          // A lazy list may build two occurrences in the final viewport. Avoid
          // asking scrollUntilVisible to resolve a non-unique finder.
          await t.drag(scrollers.first, const Offset(0, -250));
          await t.pump();
        }
        expect(target, findsWidgets,
            reason: '业务控件 ${scenario.name}: ${scenario.marker}');
        await reveal(t, target.first);
        expect(target.hitTestable(), findsWidgets, reason: scenario.marker);
        await saveCurrent(t, boundary,
            '${variant.width.toInt()}_${scenario.name}_section', size);
        if (scenario.name == 'organization_owner' ||
            scenario.name == 'organization_member') {
          final owner = scenario.name == 'organization_owner';
          expect(find.text('当前身份 · 青禾制作工作室（${owner ? '机构负责人' : '机构成员'}）'),
              findsOneWidget);
          await t.tap(target.hitTestable().first);
          await frames(t);
          final mcn = find.text('MCN 经营与委派');
          await reveal(t, mcn);
          expect(mcn.hitTestable(), findsOneWidget);
          expect(
              adapter.requests.where((r) => r.path == '/api/v1/wallet/summary'),
              isEmpty);
          await saveCurrent(t, boundary,
              '${variant.width.toInt()}_${scenario.name}_mcn', size);
        }
        if (scenario.name == 'story_draft') {
          expect(t.widget<TextField>(target).controller!.text, '保存过的文字');
        }
        if (scenario.name == 'wallet_recharge') {
          expect(
              t
                  .widget<FilledButton>(
                      find.widgetWithText(FilledButton, '充值服务暂未开放'))
                  .onPressed,
              isNull);
        }
        if (scenario.name == 'license_expired') {
          expect(find.textContaining('私有正文'), findsNothing);
          expect(adapter.requests.where((r) => r.path.endsWith('/content')),
              isEmpty);
        }
        if (scenario.name == 'conversation_archived') {
          expect(
              t
                  .widget<FilledButton>(
                      find.widgetWithText(FilledButton, '发送本单商业消息'))
                  .onPressed,
              isNull);
        }
        if (scenario.name == 'cashier') {
          expect(cashierAction(t).onPressed, isNull, reason: '未明确核对金额不可办理');
        }
        expect(t.takeException(), isNull, reason: '业务内容 ${scenario.name}');
        expect(
            adapter.requests.where((r) =>
                r.method != 'GET' &&
                [
                  '/api/v1/trade/',
                  '/api/v1/guardians/',
                  '/api/v1/wallet/',
                  '/api/v1/licensing/',
                  '/api/v1/production/',
                  '/api/v1/privacy/',
                  '/api/v1/invoices/',
                  '/api/v1/artists/',
                  '/api/v1/gigs/',
                  '/api/v1/support/',
                  '/api/v1/infringement/',
                  '/api/v1/redemption/',
                  '/api/v1/auditions/',
                  '/api/v1/notices/',
                  '/api/v1/cocreation/',
                  '/api/v1/customization-',
                  '/api/v1/finance/',
                  '/api/v1/projects/',
                  '/api/v1/stock/',
                  '/api/v1/me/collections/'
                ].any(r.path.startsWith)),
            isEmpty);
        if (loading != null) {
          expect(find.text('当前筛选没有仍有效的已审公开通告。'), findsNothing);
          loading.complete(envelope({'items': [], 'next_cursor': null}));
          await frames(t);
          expect(find.text('当前筛选没有仍有效的已审公开通告。'), findsOneWidget);
        }
        await t.pumpWidget(const SizedBox.shrink());
        await frames(t);
      });
    }
  }
}
