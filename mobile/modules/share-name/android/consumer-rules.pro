# share-in-v1 (ShareNameModule.sharedText): the share intent expo-sharing keeps is read by name (expo-sharing comes
# prebuilt, so it is no Gradle project to depend on). A minified release build would rename or drop it otherwise, and
# the text that came with a picture would be left out again without an error.
-keep class expo.modules.sharing.SharingSingleton {
  public static final expo.modules.sharing.SharingSingleton INSTANCE;
  public final android.content.Intent getIntent();
}
