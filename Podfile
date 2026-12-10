platform :ios, '15.0'
target 'Shoof' do
  pod 'MobileVLCKit', '~> 3.6.0'
end
post_install do |pi|
  pi.pods_project.targets.each do |t|
    t.build_configurations.each do |c|
      c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.0'
      c.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
    end
  end
end
