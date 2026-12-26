import 'dart:async';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../account/account_session.dart';
import '../account/account_theme.dart';
import '../auditions/auditions_models.dart';
import '../stock/stock_models.dart';
import '../stock/stock_public_media.dart';
import '../stock/v5_support.dart' show v5Money;
import '../discovery/public_discovery.dart';
import '../engagement/community_support.dart' show communityMap, communityError;
import '../artists/artists_pages.dart'
    show openArtistPublicDetails, openArtistFilters;
import '../artists/artists_public_media.dart';
import '../notices/notices_models.dart';
import '../stock/stock_public_card.dart';
import '../widgets/editorial_icons.dart';
import 'plaza_data.dart';

const _wash = AccountTheme.surface;

String plazaCityLabel(String value) => value.isEmpty
    ? '全部城市'
    : value.endsWith('市')
        ? value.substring(0, value.length - 1)
        : value;

String _cityRoute(String path, String city, {String tag = ''}) =>
    Uri(path: path, queryParameters: {
      if (city.isNotEmpty) 'city': city,
      if (tag.isNotEmpty) 'tag': tag,
    }).toString();

class PlazaPage extends StatefulWidget {
  const PlazaPage(
      {super.key,
      required this.session,
      required this.onOpen,
      required this.onCityChanged,
      this.initialCity = '',
      this.active = true});
  final AccountSession session;
  final Future<void> Function(String) onOpen;
  final ValueChanged<String> onCityChanged;
  final String initialCity;
  final bool active;

  @override
  State<PlazaPage> createState() => _PlazaPageState();
}

class _PlazaPageState extends State<PlazaPage> {
  late final data = PlazaData(widget.session, city: widget.initialCity);
  int channel = 0, _cityVersion = 0;
  bool _ready = false, _started = false;
  String? _cityNotice;
  static const _cityPreference = 'plaza_manual_city_v1';

  @override
  void initState() {
    super.initState();
    unawaited(_restoreCity());
  }

  Future<void> _restoreCity() async {
    final version = _cityVersion;
    try {
      final preferences = await SharedPreferences.getInstance();
      final saved = preferences.getString(_cityPreference);
      if (!mounted) return;
      if (saved != null && version == _cityVersion) {
        data.city = saved;
        widget.onCityChanged(saved);
      }
    } catch (_) {
      // Browsing is still available when device preference storage is blocked.
    }
    if (!mounted) return;
    _ready = true;
    if (widget.active) {
      _started = true;
      await data.load();
    }
  }

  @override
  void didUpdateWidget(PlazaPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_ready && widget.active && !oldWidget.active && !_started) {
      _started = true;
      unawaited(data.load());
    }
  }

  Future<void> _chooseCity() async {
    final selected = await Navigator.push<String>(
        context,
        MaterialPageRoute(
            builder: (_) => PlazaCityPage(
                session: widget.session,
                currentCity: data.city,
                availableCities: data.availableCities)));
    if (!mounted || selected == null) return;
    await _useCity(selected);
  }

  Future<void> _useCity(String selected) async {
    _cityVersion++;
    _cityNotice = null;
    widget.onCityChanged(selected);
    unawaited(data.changeCity(selected));
    try {
      final preferences = await SharedPreferences.getInstance();
      if (!await preferences.setString(_cityPreference, selected)) {
        throw StateError('city preference was not saved');
      }
    } catch (_) {
      if (mounted) {
        setState(() => _cityNotice = '城市已切换，本次选择暂未保存到本机。');
      }
    }
  }

  Future<void> _openAll() async {
    await Navigator.push<void>(
        context,
        MaterialPageRoute(
            builder: (_) =>
                PlazaDirectoryPage(city: data.city, onOpen: widget.onOpen)));
    if (mounted && widget.active) unawaited(data.load());
  }

  static const _v52Canvas = AccountTheme.canvas;
  static const _v52Surface = AccountTheme.surface;
  static const _v52Mint = AccountTheme.accent;
  static const _v52Muted = AccountTheme.muted;
  static const _v52Border = AccountTheme.border;

  Widget _header() => Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 10, 2),
      child: LayoutBuilder(builder: (context, box) {
        final navigation = Row(children: [
          for (final (index, label) in ['精选', '艺人', '视频'].indexed)
            Expanded(
              child: Semantics(
                selected: index == channel,
                button: true,
                child: InkWell(
                  key: ValueKey('plaza-channel-$index'),
                  onTap: () => setState(() => channel = index),
                  borderRadius: BorderRadius.circular(20),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 44),
                    child: Center(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: index == channel
                              ? AccountTheme.selectedSurface : _v52Surface,
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                          child: Text(label, textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12,
                              fontWeight: index == channel ? FontWeight.w600 : FontWeight.w400,
                              color: index == channel ? _v52Mint : _v52Muted)),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ]);
        final tools = Row(mainAxisSize: MainAxisSize.min, children: [
          TextButton(
            key: const ValueKey('plaza-city'),
            onPressed: _chooseCity,
            style: TextButton.styleFrom(
              foregroundColor: _v52Muted,
              padding: const EdgeInsets.symmetric(horizontal: 6),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 76),
                child: Text(plazaCityLabel(data.city), maxLines: 1,
                    overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12)),
              ),
              const Text(' · ', style: TextStyle(fontSize: 12)),
            ]),
          ),
          Tooltip(message: '搜索',
            child: TextButton(
              onPressed: () => widget.onOpen(_cityRoute('/search', data.city)),
              style: TextButton.styleFrom(
                foregroundColor: _v52Muted,
                padding: const EdgeInsets.symmetric(horizontal: 5)),
              child: const Text('搜索', style: TextStyle(fontSize: 12)))),
        ]);
        final stacked = box.maxWidth < 279 ||
            MediaQuery.textScalerOf(context).scale(14) > 20;
        return stacked
            ? Column(children: [
                navigation,
                Align(alignment: Alignment.centerRight, child: tools)
              ])
            : Row(children: [
                ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 165),
                    child: SizedBox(
                        width: (box.maxWidth - 150).clamp(0, 165).toDouble(),
                        child: navigation)),
                const Spacer(),
                tools,
              ]);
      }));

  Widget _moreTools() => Padding(
        padding: const EdgeInsets.only(top: 16, bottom: 20),
        child: Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            TextButton(
                onPressed: () => setState(() => channel = 3),
                key: const ValueKey('plaza-channel-3'),
                child: const Text('同城')),
            TextButton(
                onPressed: () => widget.onOpen('/engagement?view=rankings'),
                child: const Text('艺人榜')),
            TextButton(
                onPressed: () =>
                    widget.onOpen(_cityRoute('/directory', data.city)),
                child: const Text('找机构')),
            TextButton(onPressed: _openAll, child: const Text('全部')),
            TextButton(
                onPressed: () => widget.onOpen('/customization'),
                child: const Text('我的故事与草稿')),
          ],
        ),
      );

  Widget _heading(String title,
          {String? link, VoidCallback? onTap, double top = 20}) =>
      Padding(
          padding: EdgeInsets.only(top: top, bottom: 12),
          child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            Expanded(
                child: Semantics(
                    header: true,
                    child: Text(title,
                        style: const TextStyle(
                            fontFamily: AccountTheme.serif,
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                            height: 25 / 18)))),
            if (link != null)
              TextButton(
                  onPressed: onTap,
                  style: TextButton.styleFrom(
                      foregroundColor: AccountTheme.text,
                      padding: const EdgeInsets.only(left: 8),
                      alignment: Alignment.centerRight),
                  child: Text(link, style: const TextStyle(fontSize: 12))),
          ]));

  Widget _panel(String title, String message,
          {String? action, VoidCallback? onTap, bool busy = false}) =>
      Container(
          decoration: BoxDecoration(
              color: _wash, borderRadius: BorderRadius.circular(20)),
          padding: const EdgeInsets.all(14),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (busy) ...[
              const LinearProgressIndicator(minHeight: 2),
              const SizedBox(height: 12),
            ],
            Text(title,
                style: const TextStyle(
                    fontFamily: AccountTheme.serif,
                    fontSize: 16,
                    fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Text(message,
                style: const TextStyle(
                    fontSize: 12, height: 1.6, color: AccountTheme.muted)),
            if (action != null)
              Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                      onPressed: onTap,
                      style: TextButton.styleFrom(padding: EdgeInsets.zero),
                      child:
                          Text(action, style: const TextStyle(fontSize: 12)))),
          ]));

  List<Widget> _feedState<T>(PlazaFeed<T> feed, String title, String empty,
          VoidCallback retry, VoidCallback more) =>
      [
        if (feed.busy && feed.items.isEmpty)
          _panel('正在读取$title', '各类内容分别读取，已完成的栏目可先浏览。', busy: true)
        else if (feed.error != null)
          _panel('$title读取未完成', feed.error!, action: '重新读取', onTap: retry)
        else if (feed.hasRead && feed.items.isEmpty)
          _panel(
              feed.cursor != null ? '本页暂无匹配' : empty,
              feed.cursor != null
                  ? '仍有下一页，请继续读取后再判断是否没有结果。'
                  : '可以切换城市或筛选，查看其他公开内容。',
              action: feed.cursor != null ? '继续读取' : '重新读取',
              onTap: feed.cursor != null ? more : retry),
      ];

  Widget _stars() => Column(children: [
        _heading('精选艺人',
            top: channel == 0 ? 16 : 20,
            link: '全部精选 ↗',
            onTap: () =>
                widget.onOpen(_cityRoute('/directory/featured', data.city))),
        if (data.featured.busy) const LinearProgressIndicator(),
        if (data.featured.error != null)
          _panel('精选暂时无法读取', data.featured.error!),
        if (!data.featured.busy &&
            data.featured.error == null &&
            data.featured.items.isEmpty)
          _panel(
              '当前暂无获准展示的精选',
              data.featured.cursor == null
                  ? '可继续查看本地艺人，或切换城市。'
                  : '本页暂无资料，可继续读取。'),
        _grid(
            data.featured.items,
            4,
            10,
            (row) =>
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _artistCard(communityMap(row['artist']), featured: true),
                  Text(row['recommendation'],
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontSize: 11,
                          height: 1.5,
                          color: AccountTheme.muted)),
                ])),
        if (data.featured.cursor != null)
          TextButton(
              onPressed: data.featured.busy
                  ? null
                  : () => data.loadFeatured(more: true),
              child: const Text('继续读取精选')),
        if (data.featured.error != null)
          TextButton(
              onPressed: data.featured.busy ? null : () => data.loadFeatured(),
              child: const Text('重读精选')),
        Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Column(children: [
              Text('当前城市 · ${plazaCityLabel(data.city)}',
                  style:
                      const TextStyle(fontSize: 12, color: AccountTheme.muted)),
              const SizedBox(height: 4),
              const Text('运营推荐，不代表明星认证或成绩排名。',
                  style: TextStyle(fontSize: 11, color: AccountTheme.muted)),
            ])),
        const Divider(height: 1),
      ]);

  Future<void> _openArtist(Map<String, dynamic> listing) async {
    await openArtistPublicDetails(context,
        session: widget.session, listing: listing);
    if (mounted && widget.active) await data.loadArtists();
  }

  Widget _grid<T>(
          List<T> items, int columns, double gap, Widget Function(T) card) =>
      LayoutBuilder(builder: (context, box) {
        final enlarged = MediaQuery.textScalerOf(context).scale(14) > 19;
        final preferred = enlarged || box.maxWidth < 300 ? 2 : columns;
        final count = box.maxWidth < 190 ||
                MediaQuery.textScalerOf(context).scale(14) > 28
            ? 1
            : preferred;
        final width = (box.maxWidth - gap * (count - 1)) / count;
        return Wrap(spacing: gap, runSpacing: enlarged ? 18 : 12, children: [
          for (final item in items) SizedBox(width: width, child: card(item))
        ]);
      });

  Widget _artistCard(Map<String, dynamic> row, {bool featured = false}) =>
      Semantics(
          button: true,
          label: '查看艺人详情，${row['display_name']}，${row['city']}',
          child: Material(
              color: AccountTheme.canvas,
              child: InkWell(
                  onTap: () => _openArtist(row),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ArtistPublicPortrait(
                            key: ValueKey(
                                '${data.artists.revision}:${row['listing_id']}'),
                            circular: featured,
                            session: widget.session,
                            listing: row,
                            onUnavailable: () => data
                                .removeUnavailableArtist(row['listing_id'])),
                        const SizedBox(height: 6),
                        Text(row['display_name'],
                            maxLines:
                                MediaQuery.textScalerOf(context).scale(14) > 19
                                    ? 2
                                    : 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontFamily: AccountTheme.serif,
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                                height: 1.4)),
                        const SizedBox(height: 2),
                        Text(
                            [
                              plazaCityLabel(row['city']),
                              ...(row['tags'] as List).cast<String>().take(1)
                            ].join(' · '),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 11,
                                height: 1.4,
                                color: AccountTheme.muted)),
                      ]))));

  Future<void> _artistFilters() async {
    final selected = await openArtistFilters(context,
        city: data.city, tag: data.tag, audition: data.audition);
    if (!mounted || selected == null) return;
    data.tag = selected.tag;
    data.audition = selected.audition;
    if (selected.city != data.city) {
      await _useCity(selected.city);
    } else {
      await data.loadArtists();
    }
  }

  List<Widget> _artists({bool compact = false}) => [
        _heading('本地艺人',
            link: compact ? '全部艺人 ↗' : null,
            onTap: () => setState(() => channel = 1)),
        if (!compact) ...[
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton.icon(
                onPressed: _artistFilters,
                icon: const Icon(EditorialIcons.arrowDown, size: 14),
                label: Text(data.tag.isEmpty ? '全部标签' : data.tag)),
            OutlinedButton(
                style: OutlinedButton.styleFrom(
                    side: BorderSide(
                        color: data.audition
                            ? AccountTheme.vermilion
                            : AccountTheme.border)),
                onPressed: () =>
                    data.filterArtists(tag: data.tag, audition: !data.audition),
                child: const Text('试镜展示')),
            OutlinedButton.icon(
                onPressed: _artistFilters,
                icon: const Icon(EditorialIcons.filter, size: 16),
                label: const Text('筛选')),
          ]),
          const SizedBox(height: 18),
        ],
        if (compact && (data.tag.isNotEmpty || data.audition))
          Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(
                  [
                    '当前筛选',
                    if (data.tag.isNotEmpty) data.tag,
                    if (data.audition) '试镜展示',
                  ].join(' · '),
                  style: const TextStyle(
                      fontSize: 12, color: AccountTheme.muted))),
        ..._feedState(data.artists, '艺人', '当前城市暂无公开艺人', data.loadArtists,
            () => data.loadArtists(more: true)),
        if (data.artists.items.isNotEmpty)
          _grid(
              compact
                  ? data.artists.items.take(8).toList()
                  : data.artists.items,
              compact ? 4 : 3,
              compact ? 6.5 : 12,
              _artistCard),
        if (!compact &&
            data.artists.cursor != null &&
            data.artists.items.isNotEmpty)
          Padding(
              padding: const EdgeInsets.only(top: 18),
              child: OutlinedButton(
                  onPressed: data.artists.busy
                      ? null
                      : () => data.loadArtists(more: true),
                  child: Text(data.artists.busy ? '正在读取' : '查看更多艺人 ↗'))),
        if (!compact) ...[
          const SizedBox(height: 14),
          const Text('姓名、城市与特长均以公开资料为准。',
              style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
        ],
      ];

  List<Widget> _works({bool compact = false}) => [
        _heading('作品精选',
            link: '全部作品 ↗', onTap: () => widget.onOpen('/stock/catalog')),
        if (!compact) ...[
          const Text('查看获准预览，购买前核对个人许可。',
              style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
          const SizedBox(height: 18),
        ],
        ..._feedState(data.works, '作品', '暂无公开作品', data.loadWorks,
            () => data.loadWorks(more: true)),
        if (data.works.items.isNotEmpty)
          _grid(
              compact ? data.works.items.take(6).toList() : data.works.items,
              2,
              8,
              (offer) => StockPublicCard(
                  session: widget.session,
                  offer: offer,
                  onRefreshOffer: data.loadWorks,
                  onTap: () async {
                    await widget.onOpen('/stock/video?listingId=${offer.id}');
                    if (mounted && widget.active) await data.loadWorks();
                  })),
        if (!compact) ...[
          if (data.works.cursor != null && data.works.items.isNotEmpty)
            OutlinedButton(
                onPressed:
                    data.works.busy ? null : () => data.loadWorks(more: true),
                child: const Text('继续读取作品')),
          const SizedBox(height: 18),
          const Text('作品按公开目录展示，面向全部城市。',
              style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
        ],
      ];

  Widget _notice(NoticePublic row) => InkWell(
      onTap: () async {
        await widget.onOpen('/notices/public?noticeId=${row.id}');
        if (mounted && widget.active) await data.loadNotices();
      },
      child: Container(
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
              color: AccountTheme.surface,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: AccountTheme.border)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Padding(
                padding: EdgeInsets.only(top: 7),
                child: SizedBox(
                    width: 7,
                    height: 7,
                    child: ColoredBox(color: AccountTheme.vermilion))),
            const SizedBox(width: 7),
            SizedBox(
                width: 48,
                child: Text(noticeTypes[row.notice['type']]!,
                    style: const TextStyle(fontSize: 11, height: 1.6))),
            const SizedBox(width: 8),
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text(row.notice['title'],
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontFamily: AccountTheme.serif,
                          fontSize: 17,
                          height: 1.4,
                          fontWeight: FontWeight.w700)),
                  const SizedBox(height: 5),
                  Text('${plazaCityLabel(row.notice['city'])} · 查看通告',
                      style: const TextStyle(
                          fontSize: 12,
                          height: 1.5,
                          color: AccountTheme.muted)),
                ])),
            const SizedBox(width: 8),
            const Icon(EditorialIcons.arrowRight, size: 20),
          ])));

  List<Widget> _notices({bool compact = false}) => [
        _heading('同城机会',
            link: compact ? '更多 ↗' : plazaCityLabel(data.city),
            onTap: compact ? () => setState(() => channel = 3) : _chooseCity),
        if (!compact) ...[
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final option
                in <String?, String>{null: '全部', ...noticeTypes}.entries)
              OutlinedButton(
                  style: OutlinedButton.styleFrom(
                      side: BorderSide(
                          color: data.noticeType == option.key
                              ? AccountTheme.vermilion
                              : AccountTheme.border)),
                  onPressed: () => data.filterNotices(option.key),
                  child: Text(option.value)),
          ]),
          const SizedBox(height: 14),
        ],
        ..._feedState(data.notices, '通告', '当前城市暂无公开通告', data.loadNotices,
            () => data.loadNotices(more: true)),
        if (compact && data.noticeType != null)
          Text('当前类别 · ${noticeTypes[data.noticeType]}',
              style: const TextStyle(fontSize: 12, color: AccountTheme.muted)),
        for (final row
            in compact ? data.notices.items.take(2) : data.notices.items)
          _notice(row),
        if (!compact) ...[
          if (data.notices.cursor != null && data.notices.items.isNotEmpty)
            OutlinedButton(
                onPressed: data.notices.busy
                    ? null
                    : () => data.loadNotices(more: true),
                child: const Text('继续读取通告')),
          const SizedBox(height: 16),
          OutlinedButton(
              onPressed: () =>
                  widget.onOpen(_cityRoute('/notices/catalog', data.city)),
              child: const Text('查看全部通告 ↗')),
          const SizedBox(height: 12),
          const Text('投稿为单向递交，感兴趣后由平台客服跟进。',
              style: TextStyle(
                  fontSize: 12, height: 1.6, color: AccountTheme.muted)),
        ],
      ];

  Widget _story() => Padding(
      padding: const EdgeInsets.symmetric(vertical: 20),
      child: LayoutBuilder(builder: (context, box) {
        final enlarged = MediaQuery.textScalerOf(context).scale(14) > 19;
        final title =
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('把你的故事拍成片',
              style: TextStyle(
                  fontFamily: AccountTheme.serif,
                  fontSize: 19,
                  height: 1.4,
                  fontWeight: FontWeight.w900)),
          TextButton(
              style: TextButton.styleFrom(
                  padding: EdgeInsets.zero,
                  foregroundColor: AccountTheme.muted),
              onPressed: () => widget.onOpen('/customization'),
              child: const Text('我的故事与草稿 ↗', style: TextStyle(fontSize: 12))),
        ]);
        final button = FilledButton(
            style: FilledButton.styleFrom(
                backgroundColor: AccountTheme.accent,
                foregroundColor: AccountTheme.onAccent),
            onPressed: () => widget.onOpen('/customization/new'),
            child: const Text('写下故事'));
        return enlarged
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [title, button])
            : Row(children: [Expanded(child: title), button]);
      }));

  Future<void> _openWork(StockOffer offer) async {
    await widget.onOpen('/stock/video?listingId=${offer.id}');
    if (mounted && widget.active) await data.loadWorks();
  }

  Widget _editorialHeading(String title, String action, VoidCallback onTap) =>
      Padding(
        padding: const EdgeInsets.only(top: 7),
        child: Row(children: [
          Expanded(
              child: Semantics(
                  header: true,
                  child: Text(title,
                      style: const TextStyle(
                          fontSize: 18, fontWeight: FontWeight.w700)))),
          Flexible(
              child: TextButton(
                  onPressed: onTap,
                  style: TextButton.styleFrom(foregroundColor: _v52Muted),
                  child: Text(action,
                      textAlign: TextAlign.end,
                      style: const TextStyle(fontSize: 12)))),
        ]),
      );

  Widget _film(StockOffer offer, {bool hero = false}) => Material(
        color: _v52Surface,
        borderRadius: BorderRadius.circular(hero ? 20 : 12),
        clipBehavior: Clip.antiAlias,
        child: Semantics(
          button: true,
          label: '${hero ? '查看影片预览' : '查看作品'}：${offer.title}',
          child: InkWell(
            key: ValueKey('plaza-v52-film-${offer.id}'),
            onTap: () => _openWork(offer),
            child: Stack(
              alignment: Alignment.bottomLeft,
              children: [
                StockPublicMediaView(
                  key: ValueKey((offer.id, offer.version, offer.hash)),
                  session: widget.session,
                  offer: offer,
                  editorialAspectRatio: hero ? 1.56 : 2.35,
                ),
                Positioned.fill(
                    child: IgnorePointer(
                        child: const DecoratedBox(
                  decoration: BoxDecoration(
                      gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    stops: [.36, 1],
                    colors: [Colors.transparent, Colors.black87],
                  )),
                ))),
                Padding(
                  padding: EdgeInsets.fromLTRB(hero ? 14 : 8, hero ? 40 : 12,
                      hero ? 14 : 8, hero ? 14 : 7),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(offer.title, maxLines: 2, overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700,
                          fontSize: hero ? 22 : 12, height: 1.3)),
                      if (hero) ...[
                        const SizedBox(height: 8),
                        DecoratedBox(
                          decoration: BoxDecoration(color: _v52Mint,
                            borderRadius: BorderRadius.circular(11)),
                          child: const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            child: Text('看预览', style: TextStyle(color: _v52Canvas,
                                fontSize: 14, fontWeight: FontWeight.w700))),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      );

  Widget _auditionCard(AuditionOffer offer) {
    final now = DateTime.now();
    final starts = offer.slots
        .map((s) => DateTime.parse(s['starts_at'] as String))
        .where((time) => time.isAfter(now))
        .toList()
      ..sort();
    final next = starts.firstOrNull?.toLocal();
    final slot = next == null ? '请核对档期' : '${next.month}月${next.day}日 · 公开时段';
    final price = offer.raw['unit_minor'] as int?;
    final city = (offer.raw['city'] as String).trim();
    final listing = data.artists.items
        .where((candidate) =>
            candidate['audition_public'] == true &&
            candidate['person_id'] == offer.raw['person_id'] &&
            candidate['avatar_id'] == offer.raw['avatar_id'])
        .firstOrNull;
    final name = listing?['display_name'] as String?;
    final tags = (listing?['tags'] as List?)?.whereType<String>();
    final tag = tags?.firstOrNull;
    final level = listing?['halo_level'] as int?;
    return Material(
      color: _v52Canvas,
      child: InkWell(
        key: ValueKey('plaza-v52-audition-${offer.id}'),
        onTap: () async {
          await widget.onOpen('/auditions/book?offerId=${offer.id}');
          if (mounted && widget.active) await data.loadAuditions();
        },
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: Stack(
              alignment: Alignment.bottomLeft,
              children: [
                if (listing != null)
                  ArtistPublicPortrait(
                    key: ValueKey(
                        (data.artists.revision, listing['listing_id'])),
                    session: widget.session,
                    listing: listing,
                    aspectRatio: 1.90,
                  )
                else
                  const AspectRatio(
                    aspectRatio: 1.90,
                    child: ColoredBox(
                      color: _v52Surface,
                      child: Center(
                          child: Icon(Icons.person_outline, color: _v52Muted)),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.all(7),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: const Color(0xF012201D),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: _v52Border),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 7, vertical: 3),
                      child: Text(slot,
                          style:
                              const TextStyle(color: _v52Mint, fontSize: 11)),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          Text(name == null || name.trim().isEmpty ? offer.title : name,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style:
                  const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
          Text(
              [
                if (city.isNotEmpty) plazaCityLabel(city),
                if (tag != null && tag.isNotEmpty) tag,
                if (level != null && level > 0) 'L$level',
                if (tag == null)
                  offer.raw['mode'] == 'OFFLINE' ? '线下试镜' : '线上材料试镜'
              ].join(' · '),
              style: const TextStyle(color: _v52Muted, fontSize: 11)),
          Text(price == null ? '价格未公开' : '${v5Money(price)} · 一口价',
              style: const TextStyle(color: _v52Mint, fontSize: 13)),
        ]),
      ),
    );
  }

  Widget _editorialStory() => Material(
        color: const Color(0xFF0F1C18),
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFF235746)),
        ),
        child: InkWell(
          onTap: () => widget.onOpen('/customization/new'),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(children: [
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text('把你的故事拍成电影',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                  ])),
              SizedBox(width: 8),
              Text('了解', style: TextStyle(color: _v52Mint, fontSize: 12)),
            ]),
          ),
        ),
      );

  List<Widget> _editorialHome() {
    final works = data.works.items, auditions = data.auditions.items;
    return [
      if (works.isNotEmpty) _film(works.first, hero: true),
      _editorialHeading('正在开放试镜', '查看全部',
          () => widget.onOpen(_cityRoute('/auditions/catalog', data.city))),
      ..._feedState(data.auditions, '试镜', '当前城市暂无公开试镜', data.loadAuditions,
          () => data.loadAuditions(more: true)),
      if (auditions.isNotEmpty)
        _grid(auditions.take(2).toList(), 2, 10, _auditionCard),
      _editorialHeading('今日作品', '视频频道 →', () => setState(() => channel = 2)),
      ..._feedState(data.works, '作品', '暂无公开作品', data.loadWorks,
          () => data.loadWorks(more: true)),
      if (works.length > 1)
        _grid(works.skip(1).take(2).toList(), 2, 10, (offer) => _film(offer)),
      const SizedBox(height: 12),
      _editorialStory(),
      _moreTools(),
    ];
  }

  Widget _login() {
    final destination = switch (channel) {
      1 => _cityRoute('/artists/catalog', data.city, tag: data.tag),
      2 => '/stock/catalog',
      3 => _cityRoute('/notices/catalog', data.city),
      _ => '/square',
    };
    return _panel('登录后浏览', '公开目录仍需登录。登录后回到当前目录和筛选。',
        action: '登录并继续',
        onTap: () => widget.onOpen(
            Uri(path: '/login', queryParameters: {'returnRoute': destination})
                .toString()));
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
      animation: data,
      builder: (context, _) => Material(
          color: _v52Canvas,
          child: ListView(
              key: PageStorageKey('plaza-channel-$channel'),
              primary: false,
              padding: EdgeInsets.zero,
              children: [
                _header(),
                Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 18),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (_cityNotice != null)
                            Text(_cityNotice!,
                                style: const TextStyle(
                                    fontSize: 12, color: AccountTheme.muted)),
                          if (!widget.session.isLoggedIn) ...[
                            const SizedBox(height: 24),
                            _login(),
                            _story(),
                            _moreTools(),
                          ] else
                            ...switch (channel) {
                              1 => [
                                  _stars(),
                                  ..._artists(),
                                  const SizedBox(height: 24)
                                ],
                              2 => [
                                  ..._works(),
                                  const Divider(height: 32),
                                  _story()
                                ],
                              3 => [..._notices(), _moreTools()],
                              _ => _editorialHome(),
                            },
                        ])),
              ])));

  @override
  void dispose() {
    data.dispose();
    super.dispose();
  }
}

class PlazaCityPage extends StatefulWidget {
  const PlazaCityPage(
      {super.key,
      required this.currentCity,
      required this.availableCities,
      this.session});
  final String currentCity;
  final Set<String> availableCities;
  final AccountSession? session;
  @override
  State<PlazaCityPage> createState() => _PlazaCityPageState();
}

class _PlazaCityPageState extends State<PlazaCityPage> {
  final field = TextEditingController();
  String? error, cityError;
  List<Map<String, dynamic>> cities = [];
  @override
  void initState() {
    super.initState();
    loadCities();
  }

  Future<void> loadCities() async {
    if (widget.session == null) return;
    try {
      final rows = await readQuickCities(widget.session!);
      if (mounted) {
        setState(() {
          cities = rows;
          cityError = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => cityError = communityError(e));
    }
  }

  String _queryValue(String label) => widget.availableCities.firstWhere(
      (value) => plazaCityLabel(value) == label,
      orElse: () => plazaCityLabel(widget.currentCity) == label
          ? widget.currentCity
          : '$label市');

  Widget _title(String title) => Padding(
      padding: const EdgeInsets.only(top: 26, bottom: 14),
      child: Text(title,
          style: const TextStyle(
              fontFamily: AccountTheme.serif,
              fontSize: 24,
              height: 1.4,
              fontWeight: FontWeight.w900)));

  void _manual() {
    final city = field.text.trim();
    if (city.isEmpty) {
      setState(() => error = '请填写城市名称，或选择全部城市。');
      return;
    }
    Navigator.pop(context, city);
  }

  @override
  Widget build(BuildContext context) => AccountTheme(
      plaza: true,
      child: Scaffold(
          appBar: AppBar(title: const Text('选择城市')),
          body: SafeArea(
              child: ListView(
                  padding: const EdgeInsets.fromLTRB(18, 16, 18, 24),
                  children: [
                TextField(
                    key: const ValueKey('plaza-city-input'),
                    controller: field,
                    maxLength: 100,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _manual(),
                    decoration: InputDecoration(
                        labelText: '搜索或手动输入城市',
                        hintText: '输入城市名称',
                        errorText: error)),
                Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                        onPressed: _manual, child: const Text('使用输入城市'))),
                _title('当前浏览'),
                Text(plazaCityLabel(widget.currentCity),
                    style: const TextStyle(
                        fontFamily: AccountTheme.serif,
                        fontSize: 32,
                        height: 1.4,
                        fontWeight: FontWeight.w900)),
                const SizedBox(height: 10),
                const Text('手动选择优先，重新进入时保留选择。',
                    style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
                _title('当前位置'),
                const Text('暂未获取所在城市，可直接手动选择。',
                    style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
                const SizedBox(height: 14),
                const OutlinedButton(
                    onPressed: null, child: Text('获取当前位置 · 暂未开放')),
                _title('快捷城市'),
                if (cityError != null) ...[
                  Text('快捷城市暂时无法读取，可继续手动输入。'),
                  TextButton(onPressed: loadCities, child: const Text('重读快捷城市'))
                ],
                LayoutBuilder(builder: (context, box) {
                  final columns =
                      MediaQuery.textScalerOf(context).scale(14) > 19 ? 2 : 3;
                  return Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final entry in cities)
                      SizedBox(
                          width: (box.maxWidth - (columns - 1) * 8) / columns,
                          child: OutlinedButton(
                              style: OutlinedButton.styleFrom(
                                  side: BorderSide(
                                      color:
                                          plazaCityLabel(widget.currentCity) ==
                                                  entry['name']
                                              ? AccountTheme.vermilion
                                              : AccountTheme.border)),
                              onPressed: () => Navigator.pop(
                                  context, _queryValue(entry['name'])),
                              child: Text(entry['name']))),
                  ]);
                }),
                const SizedBox(height: 20),
                OutlinedButton(
                    onPressed: () => Navigator.pop(context, ''),
                    child: const Text('查看全部城市')),
                const SizedBox(height: 18),
                const Text('无法定位时，可直接选择城市。',
                    style: TextStyle(
                        fontSize: 12, height: 1.6, color: AccountTheme.muted)),
              ]))));

  @override
  void dispose() {
    field.dispose();
    super.dispose();
  }
}

class PlazaDirectoryPage extends StatelessWidget {
  const PlazaDirectoryPage(
      {super.key, required this.city, required this.onOpen});
  final String city;
  final Future<void> Function(String) onOpen;

  @override
  Widget build(BuildContext context) => AccountTheme(
      plaza: true,
      child: Scaffold(
          appBar: AppBar(title: const Text('全部功能')),
          body: SafeArea(
              child: ListView(padding: const EdgeInsets.all(18), children: [
            const Text('发现、办理与本人记录',
                style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
            for (final group in <(String, List<(String, String, String)>)>[
              (
                '发现',
                [
                  (
                    '艺人目录',
                    '城市、标签与试镜展示筛选',
                    _cityRoute('/artists/catalog', city)
                  ),
                  ('现成作品', '详情、获准预览与个人许可', '/stock/catalog'),
                  ('艺人榜单与月度评选', '已公开资料与当前榜单', '/engagement?view=rankings'),
                  ('公开机构', '已审核机构介绍与全部通告', _cityRoute('/directory', city)),
                  (
                    '精选艺人',
                    '运营推荐与当前公开档案',
                    _cityRoute('/directory/featured', city)
                  ),
                  ('找出品人', '按公开业务事实查看', '/engagement?view=buyers'),
                  ('搜索与匹配', '按城市和类型查找公开目录', _cityRoute('/search', city)),
                ]
              ),
              (
                '办理',
                [
                  (
                    '试镜预约',
                    '查看真实服务与可用时间',
                    _cityRoute('/auditions/catalog', city)
                  ),
                  (
                    '通告与投稿',
                    '公开详情、本人授权与单向递交',
                    _cityRoute('/notices/catalog', city)
                  ),
                  ('写下故事', '保存草稿并按模板提交', '/customization/new'),
                  ('平台制作服务', '核对公开服务与原约定', '/production/services'),
                ]
              ),
              (
                '我的',
                [
                  ('我的故事与草稿', '继续填写与查看受理进度', '/customization'),
                  ('订单与报价', '原报价、付款与记录', '/orders'),
                  ('制作与交付', '参与项目与获准交付作品', '/production'),
                  ('合同与原约定', '按权限查看当时保存的内容', '/contract'),
                  ('我已购买的作品', '原个人许可和获准文件', '/stock/purchases'),
                  ('系统与业务通知', '当前账号和办事主体的通知', '/operations/notifications'),
                  ('账号与身份', '核对本次办事身份', '/account'),
                ]
              ),
            ]) ...[
              Padding(
                  padding: const EdgeInsets.only(top: 28, bottom: 10),
                  child: Text(group.$1,
                      style: const TextStyle(
                          fontFamily: AccountTheme.serif,
                          fontSize: 24,
                          fontWeight: FontWeight.w900))),
              for (final entry in group.$2)
                _PlazaDirectoryEntry(
                    title: entry.$1,
                    subtitle: entry.$2,
                    onTap: () => onOpen(entry.$3)),
            ],
          ]))));
}

class PlazaSearchPage extends StatelessWidget {
  const PlazaSearchPage({super.key, this.initialCity = ''});
  final String initialCity;
  @override
  Widget build(BuildContext context) =>
      PublicSearchPage(initialCity: initialCity);
}

class _PlazaDirectoryEntry extends StatelessWidget {
  const _PlazaDirectoryEntry(
      {required this.title, required this.subtitle, required this.onTap});
  final String title, subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
      button: true,
      label: '$title，$subtitle',
      child: Material(
          color: AccountTheme.canvas,
          child: InkWell(
              onTap: onTap,
              child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  constraints: const BoxConstraints(minHeight: 68),
                  decoration: const BoxDecoration(
                      border: Border(
                          bottom: BorderSide(
                              color: AccountTheme.border, width: .6))),
                  child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                            width: 64,
                            child: Row(children: [
                              const SizedBox(
                                  width: 7,
                                  height: 7,
                                  child: ColoredBox(
                                      color: AccountTheme.vermilion)),
                              const SizedBox(width: 7),
                              const Text('入口',
                                  style: TextStyle(fontSize: 11, height: 1.8)),
                            ])),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text(title,
                                  style: const TextStyle(
                                      fontFamily: AccountTheme.serif,
                                      fontSize: 17,
                                      fontWeight: FontWeight.w700,
                                      height: 1.4)),
                              const SizedBox(height: 3),
                              Text(subtitle,
                                  style: const TextStyle(
                                      fontSize: 12,
                                      color: AccountTheme.muted,
                                      height: 1.6)),
                            ])),
                        const SizedBox(width: 8),
                        const Icon(EditorialIcons.arrowRight, size: 20),
                      ])))));
}
