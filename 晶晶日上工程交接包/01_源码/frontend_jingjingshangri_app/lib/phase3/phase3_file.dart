import 'dart:typed_data';

typedef FileSlice = Future<Uint8List> Function(int start, int end);

class Phase3File {
  const Phase3File(this.name, this.size, this.read);

  final String name;
  final int size;
  final FileSlice read;
}
