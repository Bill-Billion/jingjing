import 'package:flutter/material.dart';
import '../account/account_theme.dart';

Widget cocreationSection(String title, List<Widget> children) => Container(
    margin: const EdgeInsets.only(bottom: 12),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
        color: AccountTheme.surface,
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: AccountTheme.border)),
    child: Material(type: MaterialType.transparency, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(title, style: const TextStyle(
          fontFamily: AccountTheme.sans, fontSize: 18,
          fontWeight: FontWeight.w700, height: 1.4)),
      const SizedBox(height: 8),
      ...children,
    ])));

Widget cocreationGuide(String title, String detail) => cocreationSection(title, [
    const Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Icon(Icons.people_outline, size: 18, color: AccountTheme.accent),
      SizedBox(width: 8),
      Expanded(child: Text('本人资料 · 独立授权 · 同一房间',
          style: TextStyle(color: AccountTheme.accent, fontSize: 12))),
    ]),
    const SizedBox(height: 12),
    Text(detail, style: const TextStyle(
        color: AccountTheme.muted, fontSize: 13, height: 1.6)),
  ]);
