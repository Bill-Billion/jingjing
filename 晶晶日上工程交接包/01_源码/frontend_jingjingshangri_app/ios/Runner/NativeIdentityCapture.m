#import "NativeIdentityCapture.h"
#import <TargetConditionals.h>

#if __has_include(<BytedFaceVerifySdk/BytedCertWrapper.h>) && !TARGET_OS_SIMULATOR
#import <BytedFaceVerifySdk/BytedCertWrapper.h>
#define JX_HAS_FACE_VERIFY 1
#else
#define JX_HAS_FACE_VERIFY 0
#endif

BOOL JXNativeIdentityAvailable(void) {
    return JX_HAS_FACE_VERIFY;
}

void JXNativeIdentityStart(NSString *access, NSString *secret, NSString *sts,
                           NSString *token, NSString *config, void (^done)(BOOL completed)) {
#if JX_HAS_FACE_VERIFY
    BytedCertWrapper *sdk = [BytedCertWrapper sharedInstance];
    [sdk setupSignWithStsToken:sts accessKey:access secretAccessKey:secret];
    [sdk setupTrackerWithMode:BC_COLLECT_MODE_ML_MINIMIZE completion:nil];
    [sdk startFaceLiveWithRefSource:BCRefSourceExist bytedToken:token clientConfig:config
                          callback:^(NSDictionary *result, BytedCertError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{ done(error == nil); });
    }];
#else
    done(NO);
#endif
}
