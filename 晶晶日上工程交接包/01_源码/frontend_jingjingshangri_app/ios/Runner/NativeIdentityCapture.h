#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
BOOL JXNativeIdentityAvailable(void);
void JXNativeIdentityStart(NSString *access, NSString *secret, NSString *sts,
                           NSString *token, NSString *config, void (^done)(BOOL completed));
NS_ASSUME_NONNULL_END
